#include "crawlscope/search_core.hpp"
#include <cctype>
#include <utility>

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

}
