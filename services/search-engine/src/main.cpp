#include "crawlscope/search_core.hpp"
#include <iostream>

int main() {
    crawlscope::SearchCore engine;
    auto info = engine.get_info();

    std::cout << "========================================\n";
    std::cout << " " << info.name << " v" << info.version << "\n";
    std::cout << " Compiled with: " << info.standard << "\n";
    std::cout << "========================================\n";

    std::string sample = "CrawlScope: Fast Inverted-Index Search!";
    std::cout << "Sample tokenization of: \"" << sample << "\"\n";
    auto tokens = engine.tokenize(sample);

    for (const auto& token : tokens) {
        std::cout << "  - " << token << "\n";
    }

    return 0;
}
