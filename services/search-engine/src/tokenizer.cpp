#include "crawlscope/tokenizer.hpp"
#include <cctype>
#include <cstdint>
#include <utility>

namespace crawlscope {

Tokenizer::Tokenizer(bool remove_stop_words) : remove_stop_words_(remove_stop_words) {}

const std::unordered_set<std::string>& Tokenizer::default_stop_words() {
    static const std::unordered_set<std::string> stop_words = {
        "a", "an", "and", "are", "as", "at", "be", "but", "by",
        "for", "if", "in", "into", "is", "it", "no", "not", "of",
        "on", "or", "such", "that", "the", "their", "then", "there",
        "these", "they", "this", "to", "was", "will", "with"
    };
    return stop_words;
}

bool Tokenizer::is_stop_word(std::string_view term) const {
    if (!remove_stop_words_) {
        return false;
    }
    const auto& words = default_stop_words();
    return words.find(std::string(term)) != words.end();
}

std::vector<std::string> Tokenizer::tokenize(std::string_view text) const {
    std::vector<std::string> tokens;
    std::string current;

    for (char ch : text) {
        if (std::isalnum(static_cast<unsigned char>(ch))) {
            current += static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
        } else if (!current.empty()) {
            tokens.push_back(std::move(current));
            current.clear();
        }
    }

    if (!current.empty()) {
        tokens.push_back(std::move(current));
    }

    return tokens;
}

std::vector<IndexedToken> Tokenizer::tokenize_indexed(std::string_view text) const {
    auto raw_tokens = tokenize(text);
    std::vector<IndexedToken> indexed;
    indexed.reserve(raw_tokens.size());

    for (uint32_t pos = 0; pos < static_cast<uint32_t>(raw_tokens.size()); ++pos) {
        if (!is_stop_word(raw_tokens[pos])) {
            indexed.push_back(IndexedToken{
                .term = std::move(raw_tokens[pos]),
                .position = pos
            });
        }
    }

    return indexed;
}

}
