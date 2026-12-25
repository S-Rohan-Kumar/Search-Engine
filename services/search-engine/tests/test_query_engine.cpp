#include <gtest/gtest.h>
#include "crawlscope/inverted_index.hpp"
#include "crawlscope/query_engine.hpp"
#include "crawlscope/query_parser.hpp"
#include <stdexcept>

namespace {

crawlscope::InvertedIndex build_sample_index() {
    crawlscope::InvertedIndex idx(true);
    idx.index_document({
        1,
        "https://react.dev/learn/event-loop",
        "React Event Loop",
        "JavaScript uses a single threaded event loop and call stack",
        1000
    });
    idx.index_document({
        2,
        "https://react.dev/learn/promises",
        "React Promises",
        "JavaScript promises handle async callbacks and microtask queues",
        2000
    });
    idx.index_document({
        3,
        "https://docs.python.org/3/library/asyncio.html",
        "Python Asyncio",
        "Python asyncio provides an event loop for coroutines",
        3000
    });
    idx.index_document({
        4,
        "https://blog.react.dev/2026/loop-notes",
        "Loop Notes",
        "Loop events without adjacent phrase order",
        4000
    });
    idx.index_document({
        5,
        "https://nodejs.org/en/docs/guides/timers",
        "Node Timers",
        "Node event in the loop and timer phases",
        5000
    });
    return idx;
}

}

TEST(QueryEngineTest, HandlesSingleTermMissingTermAndCaseNormalization) {
    auto idx = build_sample_index();
    crawlscope::QueryEngine engine(idx);

    auto js = engine.search("JavaScript");
    EXPECT_EQ(js.total_hits, 2U);
    EXPECT_EQ(js.matching_doc_ids, (std::vector<uint64_t>{1, 2}));

    auto missing = engine.search("rust");
    EXPECT_EQ(missing.total_hits, 0U);
    EXPECT_TRUE(missing.hits.empty());
}

TEST(QueryEngineTest, EvaluatesExplicitAndImplicitAndOrPrecedenceAndParentheses) {
    auto idx = build_sample_index();
    crawlscope::QueryEngine engine(idx);

    auto or_res = engine.search("javascript OR python");
    EXPECT_EQ(or_res.matching_doc_ids, (std::vector<uint64_t>{1, 2, 3}));

    auto implicit_and = engine.search("javascript event");
    EXPECT_EQ(implicit_and.matching_doc_ids, (std::vector<uint64_t>{1}));

    auto explicit_and = engine.search("javascript AND promises");
    EXPECT_EQ(explicit_and.matching_doc_ids, (std::vector<uint64_t>{2}));

    auto grouped = engine.search("(javascript OR python) AND loop");
    EXPECT_EQ(grouped.matching_doc_ids, (std::vector<uint64_t>{1, 3}));
}

TEST(QueryEngineTest, MatchesExactPhrasesAndPreservesStopWordGaps) {
    auto idx = build_sample_index();
    crawlscope::QueryEngine engine(idx);

    auto phrase = engine.search("\"event loop\"");
    EXPECT_EQ(phrase.matching_doc_ids, (std::vector<uint64_t>{1, 3}));

    auto stop_gap_phrase = engine.search("\"event in the loop\"");
    EXPECT_EQ(stop_gap_phrase.matching_doc_ids, (std::vector<uint64_t>{5}));

    auto long_phrase = engine.search("\"single threaded event loop\"");
    EXPECT_EQ(long_phrase.matching_doc_ids, (std::vector<uint64_t>{1}));
}

TEST(QueryEngineTest, SupportsExcludedTermsAndTopLevelNegation) {
    auto idx = build_sample_index();
    crawlscope::QueryEngine engine(idx);

    auto excluded = engine.search("\"event loop\" -python");
    EXPECT_EQ(excluded.matching_doc_ids, (std::vector<uint64_t>{1}));

    auto not_keyword = engine.search("javascript NOT promises");
    EXPECT_EQ(not_keyword.matching_doc_ids, (std::vector<uint64_t>{1}));

    auto standalone_neg = engine.search("-loop");
    EXPECT_EQ(standalone_neg.matching_doc_ids, (std::vector<uint64_t>{2}));
}

TEST(QueryEngineTest, AppliesDomainAndDateFiltersAndPagination) {
    auto idx = build_sample_index();
    crawlscope::QueryEngine engine(idx);

    auto site_filter = engine.search("loop site:react.dev");
    EXPECT_EQ(site_filter.matching_doc_ids, (std::vector<uint64_t>{1, 4}));

    crawlscope::QueryOptions exact_domain_opts;
    exact_domain_opts.domain_filter = "react.dev";
    exact_domain_opts.include_subdomains = false;
    auto exact_domain = engine.search("loop", exact_domain_opts);
    EXPECT_EQ(exact_domain.matching_doc_ids, (std::vector<uint64_t>{1}));

    crawlscope::QueryOptions date_opts;
    date_opts.min_fetched_at = 2000;
    date_opts.max_fetched_at = 4000;
    auto dated = engine.search("loop OR promises", date_opts);
    EXPECT_EQ(dated.matching_doc_ids, (std::vector<uint64_t>{2, 3, 4}));

    crawlscope::QueryOptions page_opts;
    page_opts.offset = 1;
    page_opts.limit = 2;
    page_opts.ranking_mode = crawlscope::RankingMode::DOC_ID;
    auto paged = engine.search("loop", page_opts);
    EXPECT_EQ(paged.total_hits, 4U);
    ASSERT_EQ(paged.hits.size(), 2U);
    EXPECT_EQ(paged.hits[0].doc_id, 3U);
    EXPECT_EQ(paged.hits[1].doc_id, 4U);

    crawlscope::QueryOptions past_end;
    past_end.offset = 10;
    past_end.limit = 5;
    auto empty_page = engine.search("loop", past_end);
    EXPECT_EQ(empty_page.total_hits, 4U);
    EXPECT_TRUE(empty_page.hits.empty());
}

TEST(QueryEngineTest, HandlesEmptyIndexDeletedDocumentsAndMalformedQueries) {
    crawlscope::InvertedIndex empty_idx;
    crawlscope::QueryEngine empty_engine(empty_idx);
    EXPECT_EQ(empty_engine.search("javascript").total_hits, 0U);
    EXPECT_EQ(empty_engine.search("").total_hits, 0U);

    auto idx = build_sample_index();
    idx.remove_document(1);
    crawlscope::QueryEngine engine(idx);
    EXPECT_EQ(engine.search("javascript AND \"event loop\"").total_hits, 0U);

    EXPECT_THROW(crawlscope::QueryParser::parse("(javascript AND event"), std::runtime_error);
    EXPECT_THROW(crawlscope::QueryParser::parse("\"unterminated phrase"), std::runtime_error);
    EXPECT_THROW(crawlscope::QueryParser::parse("javascript OR"), std::runtime_error);
}
