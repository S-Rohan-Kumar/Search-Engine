#pragma once

#include <cstdint>
#include <string>
#include <string_view>
#include <unordered_set>
#include <vector>

namespace crawlscope {

struct IndexedToken {
    std::string term;
    uint32_t position;
};

class Tokenizer {
public:
    explicit Tokenizer(bool remove_stop_words = true);

    std::vector<std::string> tokenize(std::string_view text) const;
    std::vector<IndexedToken> tokenize_indexed(std::string_view text) const;
    bool is_stop_word(std::string_view term) const;

    static const std::unordered_set<std::string>& default_stop_words();

private:
    bool remove_stop_words_;
};

}
