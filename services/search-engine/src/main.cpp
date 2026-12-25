#include "crawlscope/inverted_index.hpp"
#include "crawlscope/search_core.hpp"
#include <iostream>

int main() {
    crawlscope::SearchCore engine;
    auto info = engine.get_info();

    std::cout << "========================================\n";
    std::cout << " " << info.name << " v" << info.version << "\n";
    std::cout << " Compiled with: " << info.standard << "\n";
    std::cout << "========================================\n";

    crawlscope::InvertedIndex index;
    index.index_document({1, "https://example.com/js-loop", "JS Event Loop", "JavaScript event loop"});
    index.index_document({2, "https://example.com/js-promises", "JS Promises", "JavaScript promises"});
    index.index_document({3, "https://example.com/py-loop", "Python Loop", "Python event loop"});

    std::cout << "Indexed documents: " << index.total_documents()
              << ", vocabulary: " << index.vocabulary_size()
              << ", avgdl: " << index.average_document_length() << "\n";

    for (const auto& posting : index.get_postings("event")) {
        std::cout << "  term 'event' -> doc " << posting.doc_id
                  << " (tf=" << posting.term_frequency << ")\n";
    }

    return 0;
}
