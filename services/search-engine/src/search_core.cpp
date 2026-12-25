#include "crawlscope/search_core.hpp"
#include "crawlscope/tokenizer.hpp"

namespace crawlscope {

SearchCore::SearchCore() = default;

EngineInfo SearchCore::get_info() const {
    return EngineInfo{
        .name = "CrawlScope C++ Search Core",
        .version = "0.1.0",
        .standard = "C++20"
    };
}

std::vector<std::string> SearchCore::tokenize(std::string_view text) const {
    Tokenizer tokenizer(false);
    return tokenizer.tokenize(text);
}

}
