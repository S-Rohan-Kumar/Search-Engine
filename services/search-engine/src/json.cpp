#include "crawlscope/json.hpp"
#include <cctype>
#include <cmath>
#include <iomanip>
#include <sstream>
#include <stdexcept>

namespace crawlscope {

namespace {

void append_escaped_string(std::ostringstream& oss, const std::string& s) {
    oss << '"';
    for (unsigned char c : s) {
        switch (c) {
            case '"': oss << "\\\""; break;
            case '\\': oss << "\\\\"; break;
            case '\b': oss << "\\b"; break;
            case '\f': oss << "\\f"; break;
            case '\n': oss << "\\n"; break;
            case '\r': oss << "\\r"; break;
            case '\t': oss << "\\t"; break;
            default:
                if (c < 0x20) {
                    oss << "\\u" << std::hex << std::setw(4) << std::setfill('0')
                        << static_cast<unsigned int>(c) << std::dec;
                } else {
                    oss << static_cast<char>(c);
                }
                break;
        }
    }
    oss << '"';
}

void dump_value(std::ostringstream& oss, const JsonValue& v) {
    if (v.is_null()) {
        oss << "null";
    } else if (v.is_bool()) {
        oss << (std::get<bool>(v.data) ? "true" : "false");
    } else if (v.is_number()) {
        double num = std::get<double>(v.data);
        if (!std::isfinite(num)) {
            oss << "0";
        } else {
            double int_part = 0.0;
            if (std::modf(num, &int_part) == 0.0 && num >= -9e15 && num <= 9e15) {
                oss << static_cast<long long>(int_part);
            } else {
                oss << std::setprecision(12) << num;
            }
        }
    } else if (v.is_string()) {
        append_escaped_string(oss, std::get<std::string>(v.data));
    } else if (v.is_array()) {
        oss << '[';
        const auto& arr = std::get<JsonArray>(v.data);
        for (std::size_t i = 0; i < arr.size(); ++i) {
            if (i > 0) {
                oss << ',';
            }
            dump_value(oss, arr[i]);
        }
        oss << ']';
    } else if (v.is_object()) {
        oss << '{';
        const auto& obj = std::get<JsonObject>(v.data);
        bool first = true;
        for (const auto& [k, val] : obj) {
            if (!first) {
                oss << ',';
            }
            first = false;
            append_escaped_string(oss, k);
            oss << ':';
            dump_value(oss, val);
        }
        oss << '}';
    }
}

class JsonParser {
public:
    explicit JsonParser(std::string_view input) : input_(input) {}

    JsonValue parse() {
        skip_ws();
        auto val = parse_value();
        skip_ws();
        if (pos_ != input_.size()) {
            throw std::runtime_error("Unexpected trailing characters in JSON");
        }
        return val;
    }

private:
    std::string_view input_;
    std::size_t pos_ = 0;

    void skip_ws() {
        while (pos_ < input_.size() && std::isspace(static_cast<unsigned char>(input_[pos_]))) {
            ++pos_;
        }
    }

    char peek() const {
        if (pos_ >= input_.size()) {
            throw std::runtime_error("Unexpected end of JSON");
        }
        return input_[pos_];
    }

    JsonValue parse_value() {
        skip_ws();
        char ch = peek();
        if (ch == 'n') return parse_null();
        if (ch == 't' || ch == 'f') return parse_bool();
        if (ch == '"') return JsonValue(parse_string());
        if (ch == '[') return parse_array();
        if (ch == '{') return parse_object();
        if (ch == '-' || std::isdigit(static_cast<unsigned char>(ch))) return parse_number();
        throw std::runtime_error("Invalid JSON token");
    }

    JsonValue parse_null() {
        if (input_.substr(pos_, 4) == "null") {
            pos_ += 4;
            return JsonValue(nullptr);
        }
        throw std::runtime_error("Invalid null literal");
    }

    JsonValue parse_bool() {
        if (input_.substr(pos_, 4) == "true") {
            pos_ += 4;
            return JsonValue(true);
        }
        if (input_.substr(pos_, 5) == "false") {
            pos_ += 5;
            return JsonValue(false);
        }
        throw std::runtime_error("Invalid boolean literal");
    }

    std::string parse_string() {
        if (input_[pos_++] != '"') {
            throw std::runtime_error("Expected opening quote");
        }
        std::string out;
        while (pos_ < input_.size()) {
            char ch = input_[pos_++];
            if (ch == '"') {
                return out;
            }
            if (ch == '\\') {
                if (pos_ >= input_.size()) {
                    throw std::runtime_error("Unterminated escape in JSON string");
                }
                char esc = input_[pos_++];
                switch (esc) {
                    case '"': out += '"'; break;
                    case '\\': out += '\\'; break;
                    case '/': out += '/'; break;
                    case 'b': out += '\b'; break;
                    case 'f': out += '\f'; break;
                    case 'n': out += '\n'; break;
                    case 'r': out += '\r'; break;
                    case 't': out += '\t'; break;
                    case 'u': {
                        if (pos_ + 4 > input_.size()) {
                            throw std::runtime_error("Invalid unicode escape");
                        }
                        unsigned int cp = 0;
                        for (int i = 0; i < 4; ++i) {
                            char h = input_[pos_++];
                            cp <<= 4;
                            if (h >= '0' && h <= '9') cp |= static_cast<unsigned int>(h - '0');
                            else if (h >= 'a' && h <= 'f') cp |= static_cast<unsigned int>(h - 'a' + 10);
                            else if (h >= 'A' && h <= 'F') cp |= static_cast<unsigned int>(h - 'A' + 10);
                            else throw std::runtime_error("Invalid hex digit in unicode escape");
                        }
                        if (cp < 0x80) {
                            out += static_cast<char>(cp);
                        } else if (cp < 0x800) {
                            out += static_cast<char>(0xC0 | (cp >> 6));
                            out += static_cast<char>(0x80 | (cp & 0x3F));
                        } else {
                            out += static_cast<char>(0xE0 | (cp >> 12));
                            out += static_cast<char>(0x80 | ((cp >> 6) & 0x3F));
                            out += static_cast<char>(0x80 | (cp & 0x3F));
                        }
                        break;
                    }
                    default:
                        throw std::runtime_error("Unknown JSON escape");
                }
            } else {
                out += ch;
            }
        }
        throw std::runtime_error("Unterminated JSON string");
    }

    JsonValue parse_number() {
        std::size_t start = pos_;
        if (input_[pos_] == '-') ++pos_;
        while (pos_ < input_.size() && std::isdigit(static_cast<unsigned char>(input_[pos_]))) ++pos_;
        if (pos_ < input_.size() && input_[pos_] == '.') {
            ++pos_;
            while (pos_ < input_.size() && std::isdigit(static_cast<unsigned char>(input_[pos_]))) ++pos_;
        }
        if (pos_ < input_.size() && (input_[pos_] == 'e' || input_[pos_] == 'E')) {
            ++pos_;
            if (pos_ < input_.size() && (input_[pos_] == '+' || input_[pos_] == '-')) ++pos_;
            while (pos_ < input_.size() && std::isdigit(static_cast<unsigned char>(input_[pos_]))) ++pos_;
        }
        std::string slice(input_.substr(start, pos_ - start));
        return JsonValue(std::stod(slice));
    }

    JsonValue parse_array() {
        ++pos_;
        JsonArray arr;
        skip_ws();
        if (peek() == ']') {
            ++pos_;
            return JsonValue(std::move(arr));
        }
        while (true) {
            arr.push_back(parse_value());
            skip_ws();
            char next = peek();
            if (next == ']') {
                ++pos_;
                return JsonValue(std::move(arr));
            }
            if (next != ',') {
                throw std::runtime_error("Expected comma or closing bracket in JSON array");
            }
            ++pos_;
        }
    }

    JsonValue parse_object() {
        ++pos_;
        JsonObject obj;
        skip_ws();
        if (peek() == '}') {
            ++pos_;
            return JsonValue(std::move(obj));
        }
        while (true) {
            skip_ws();
            std::string key = parse_string();
            skip_ws();
            if (peek() != ':') {
                throw std::runtime_error("Expected colon in JSON object");
            }
            ++pos_;
            obj[std::move(key)] = parse_value();
            skip_ws();
            char next = peek();
            if (next == '}') {
                ++pos_;
                return JsonValue(std::move(obj));
            }
            if (next != ',') {
                throw std::runtime_error("Expected comma or closing brace in JSON object");
            }
            ++pos_;
        }
    }
};

}

bool JsonValue::is_null() const { return std::holds_alternative<std::nullptr_t>(data); }
bool JsonValue::is_bool() const { return std::holds_alternative<bool>(data); }
bool JsonValue::is_number() const { return std::holds_alternative<double>(data); }
bool JsonValue::is_string() const { return std::holds_alternative<std::string>(data); }
bool JsonValue::is_array() const { return std::holds_alternative<JsonArray>(data); }
bool JsonValue::is_object() const { return std::holds_alternative<JsonObject>(data); }

std::string JsonValue::as_string(std::string_view fallback) const {
    return is_string() ? std::get<std::string>(data) : std::string(fallback);
}

double JsonValue::as_double(double fallback) const {
    return is_number() ? std::get<double>(data) : fallback;
}

uint64_t JsonValue::as_uint64(uint64_t fallback) const {
    if (!is_number()) return fallback;
    double val = std::get<double>(data);
    if (val < 0.0) return fallback;
    return static_cast<uint64_t>(val);
}

bool JsonValue::as_bool(bool fallback) const {
    return is_bool() ? std::get<bool>(data) : fallback;
}

const JsonArray& JsonValue::as_array() const {
    static const JsonArray empty;
    return is_array() ? std::get<JsonArray>(data) : empty;
}

const JsonObject& JsonValue::as_object() const {
    static const JsonObject empty;
    return is_object() ? std::get<JsonObject>(data) : empty;
}

const JsonValue* JsonValue::get(std::string_view key) const {
    if (!is_object()) return nullptr;
    const auto& obj = std::get<JsonObject>(data);
    auto it = obj.find(std::string(key));
    if (it == obj.end()) return nullptr;
    return &it->second;
}

std::string JsonValue::dump() const {
    std::ostringstream oss;
    dump_value(oss, *this);
    return oss.str();
}

JsonValue JsonValue::parse(std::string_view input) {
    JsonParser parser(input);
    return parser.parse();
}

}
