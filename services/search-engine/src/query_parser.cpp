#include "crawlscope/query_parser.hpp"
#include <algorithm>
#include <cctype>
#include <stdexcept>

namespace crawlscope {

namespace {

enum class TokenKind {
    WORD,
    PHRASE,
    DOMAIN_FILTER,
    AND,
    OR,
    NOT,
    LPAREN,
    RPAREN,
    MINUS
};

struct LexToken {
    TokenKind kind;
    std::string text;
};

std::string to_lower_ascii(std::string_view sv) {
    std::string out;
    out.reserve(sv.size());
    for (char ch : sv) {
        out += static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
    }
    return out;
}

std::vector<LexToken> lex_query(std::string_view input) {
    std::vector<LexToken> tokens;
    std::size_t i = 0;

    while (i < input.size()) {
        char ch = input[i];
        if (std::isspace(static_cast<unsigned char>(ch))) {
            ++i;
            continue;
        }

        if (ch == '(') {
            tokens.push_back({TokenKind::LPAREN, "("});
            ++i;
            continue;
        }

        if (ch == ')') {
            tokens.push_back({TokenKind::RPAREN, ")"});
            ++i;
            continue;
        }

        if (ch == '"') {
            ++i;
            std::string phrase;
            while (i < input.size() && input[i] != '"') {
                phrase += input[i++];
            }
            if (i >= input.size()) {
                throw std::runtime_error("Unterminated phrase quote in query");
            }
            ++i;
            tokens.push_back({TokenKind::PHRASE, std::move(phrase)});
            continue;
        }

        if (ch == '-') {
            tokens.push_back({TokenKind::MINUS, "-"});
            ++i;
            continue;
        }

        std::size_t start = i;
        while (
            i < input.size() &&
            !std::isspace(static_cast<unsigned char>(input[i])) &&
            input[i] != '(' &&
            input[i] != ')' &&
            input[i] != '"'
        ) {
            ++i;
        }

        std::string raw = std::string(input.substr(start, i - start));
        if (raw == "AND") {
            tokens.push_back({TokenKind::AND, raw});
        } else if (raw == "OR") {
            tokens.push_back({TokenKind::OR, raw});
        } else if (raw == "NOT") {
            tokens.push_back({TokenKind::NOT, raw});
        } else {
            std::string lower = to_lower_ascii(raw);
            if (lower.rfind("site:", 0) == 0 && lower.size() > 5) {
                tokens.push_back({TokenKind::DOMAIN_FILTER, lower.substr(5)});
            } else if (lower.rfind("domain:", 0) == 0 && lower.size() > 7) {
                tokens.push_back({TokenKind::DOMAIN_FILTER, lower.substr(7)});
            } else {
                tokens.push_back({TokenKind::WORD, std::move(lower)});
            }
        }
    }

    return tokens;
}

class ParserState {
public:
    explicit ParserState(std::vector<LexToken> tokens) : tokens_(std::move(tokens)) {}

    std::unique_ptr<QueryNode> parse() {
        if (tokens_.empty()) {
            return std::make_unique<QueryNode>();
        }
        auto root = parse_or();
        if (pos_ < tokens_.size()) {
            throw std::runtime_error("Unexpected token in query: " + tokens_[pos_].text);
        }
        return root;
    }

private:
    std::vector<LexToken> tokens_;
    std::size_t pos_ = 0;

    bool at_end() const {
        return pos_ >= tokens_.size();
    }

    const LexToken& peek() const {
        return tokens_[pos_];
    }

    bool can_start_primary() const {
        if (at_end()) {
            return false;
        }
        TokenKind k = peek().kind;
        return k == TokenKind::WORD ||
               k == TokenKind::PHRASE ||
               k == TokenKind::DOMAIN_FILTER ||
               k == TokenKind::LPAREN ||
               k == TokenKind::MINUS ||
               k == TokenKind::NOT;
    }

    std::unique_ptr<QueryNode> parse_or() {
        auto left = parse_and();
        while (!at_end() && peek().kind == TokenKind::OR) {
            ++pos_;
            if (at_end()) {
                throw std::runtime_error("Expected expression after OR");
            }
            auto right = parse_and();
            auto node = std::make_unique<QueryNode>();
            node->type = QueryNodeType::OR;
            node->left = std::move(left);
            node->right = std::move(right);
            left = std::move(node);
        }
        return left;
    }

    std::unique_ptr<QueryNode> parse_and() {
        auto left = parse_not();
        while (!at_end()) {
            if (peek().kind == TokenKind::AND) {
                ++pos_;
                if (at_end()) {
                    throw std::runtime_error("Expected expression after AND");
                }
            } else if (!can_start_primary()) {
                break;
            }

            auto right = parse_not();
            auto node = std::make_unique<QueryNode>();
            node->type = QueryNodeType::AND;
            node->left = std::move(left);
            node->right = std::move(right);
            left = std::move(node);
        }
        return left;
    }

    std::unique_ptr<QueryNode> parse_not() {
        if (!at_end() && (peek().kind == TokenKind::MINUS || peek().kind == TokenKind::NOT)) {
            ++pos_;
            if (at_end()) {
                throw std::runtime_error("Expected expression after negation operator");
            }
            auto operand = parse_not();
            auto node = std::make_unique<QueryNode>();
            node->type = QueryNodeType::NOT;
            node->left = std::move(operand);
            return node;
        }
        return parse_primary();
    }

    std::unique_ptr<QueryNode> parse_primary() {
        if (at_end()) {
            throw std::runtime_error("Unexpected end of query");
        }

        const auto tok = tokens_[pos_++];

        if (tok.kind == TokenKind::LPAREN) {
            auto inner = parse_or();
            if (at_end() || peek().kind != TokenKind::RPAREN) {
                throw std::runtime_error("Missing closing parenthesis in query");
            }
            ++pos_;
            return inner;
        }

        if (tok.kind == TokenKind::PHRASE) {
            auto node = std::make_unique<QueryNode>();
            node->type = QueryNodeType::PHRASE;
            node->value = tok.text;
            return node;
        }

        if (tok.kind == TokenKind::DOMAIN_FILTER) {
            auto node = std::make_unique<QueryNode>();
            node->type = QueryNodeType::DOMAIN_FILTER;
            node->value = tok.text;
            return node;
        }

        if (tok.kind == TokenKind::WORD) {
            auto node = std::make_unique<QueryNode>();
            node->type = QueryNodeType::TERM;
            node->value = tok.text;
            return node;
        }

        throw std::runtime_error("Unexpected token in query: " + tok.text);
    }
};

}

std::unique_ptr<QueryNode> QueryParser::parse(std::string_view input) {
    auto tokens = lex_query(input);
    ParserState state(std::move(tokens));
    return state.parse();
}

}
