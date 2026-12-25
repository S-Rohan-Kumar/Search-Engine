#include "crawlscope/inverted_index.hpp"
#include "crawlscope/query_engine.hpp"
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
    index.index_document({1, "https://react.dev/learn", "React Event Loop", "JavaScript event loop", 1700000000});
    index.index_document({2, "https://react.dev/promises", "React Promises", "JavaScript promises", 1700000100});
    index.index_document({3, "https://docs.python.org/asyncio", "Python Asyncio", "Python event loop", 1700000200});

    crawlscope::QueryEngine query_engine(index);
    auto result = query_engine.search("(javascript OR python) AND \"event loop\" -python");

    std::cout << "Indexed documents: " << index.total_documents()
              << ", vocabulary: " << index.vocabulary_size() << "\n";
    std::cout << "Query hits: " << result.total_hits << "\n";

    for (const auto& hit : result.hits) {
        std::cout << "  [" << hit.doc_id << "] " << hit.title << " (" << hit.url << ")\n";
    }

    return 0;
}
