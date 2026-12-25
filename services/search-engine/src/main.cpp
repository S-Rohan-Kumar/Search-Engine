#include "crawlscope/inverted_index.hpp"
#include "crawlscope/pagerank.hpp"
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
    index.index_document({
        1,
        "https://react.dev/learn",
        "JavaScript Event Loop",
        "JavaScript event loop guide",
        1700000000,
        "Event Loop"
    });
    index.index_document({
        2,
        "https://react.dev/promises",
        "React Promises",
        "JavaScript promises and microtasks",
        1700000100,
        "Promises"
    });
    index.index_document({
        3,
        "https://docs.python.org/asyncio",
        "Python Asyncio",
        "Python event loop",
        1700000200,
        "Asyncio"
    });

    crawlscope::LinkGraph graph;
    graph.add_edge(2, 1);
    graph.add_edge(3, 1);
    auto pr = crawlscope::PageRankCalculator::compute(graph);

    crawlscope::QueryEngine query_engine(index);
    crawlscope::QueryOptions opts;
    opts.ranking_mode = crawlscope::RankingMode::BM25_COMBINED;
    opts.pagerank_scores = &pr.normalized_scores;
    opts.include_explanation = true;

    auto result = query_engine.search("javascript OR \"event loop\"", opts);

    std::cout << "Indexed documents: " << index.total_documents()
              << ", vocabulary: " << index.vocabulary_size() << "\n";
    std::cout << "Query hits: " << result.total_hits << "\n";

    for (const auto& hit : result.hits) {
        std::cout << "  [" << hit.doc_id << "] " << hit.title
                  << " score=" << hit.score
                  << " (" << hit.url << ")\n";
    }

    return 0;
}
