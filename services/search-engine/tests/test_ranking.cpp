#include <gtest/gtest.h>
#include "crawlscope/evaluation.hpp"
#include "crawlscope/inverted_index.hpp"
#include "crawlscope/pagerank.hpp"
#include "crawlscope/query_engine.hpp"
#include "crawlscope/ranking.hpp"
#include <cmath>
#include <filesystem>

TEST(RankingTest, ComputesManualTfIdfExampleAccurately) {
    crawlscope::InvertedIndex idx(false);
    idx.index_document({1, "https://a.test/1", "D1", "search engine search"});
    idx.index_document({2, "https://a.test/2", "D2", "search tree"});
    idx.index_document({3, "https://a.test/3", "D3", "graph algorithm"});

    const double expected_idf = std::log(3.0 / (1.0 + 2.0));
    const double expected_d1 = (2.0 / 3.0) * expected_idf;
    const double expected_d2 = (1.0 / 2.0) * expected_idf;

    auto ranked = crawlscope::Ranker::rank(
        idx,
        {"search"},
        {1, 2},
        crawlscope::RankingMode::TF_IDF
    );

    ASSERT_EQ(ranked.size(), 2U);
    EXPECT_EQ(ranked[0].doc_id, 1U);
    EXPECT_EQ(ranked[1].doc_id, 2U);
    EXPECT_NEAR(ranked[0].score, expected_d1, 1e-9);
    EXPECT_NEAR(ranked[1].score, expected_d2, 1e-9);
}

TEST(RankingTest, ComputesManualBm25AndNormalizesDocumentLength) {
    crawlscope::InvertedIndex idx(false);
    idx.index_document({1, "https://a.test/1", "Short", "bm25 ranking"});
    idx.index_document({2, "https://a.test/2", "Long", "bm25 ranking guide with extra filler words here now"});
    idx.index_document({3, "https://a.test/3", "Other", "database storage"});

    const double k1 = 1.2;
    const double b = 0.75;
    const double avgdl = (2.0 + 9.0 + 2.0) / 3.0;
    const double idf = std::log(1.0 + (3.0 - 2.0 + 0.5) / (2.0 + 0.5));
    const double expected_d1 = idf * ((1.0 * (k1 + 1.0)) / (1.0 + k1 * (1.0 - b + b * (2.0 / avgdl))));
    const double expected_d2 = idf * ((1.0 * (k1 + 1.0)) / (1.0 + k1 * (1.0 - b + b * (9.0 / avgdl))));

    auto ranked = crawlscope::Ranker::rank(
        idx,
        {"bm25"},
        {1, 2},
        crawlscope::RankingMode::BM25
    );

    ASSERT_EQ(ranked.size(), 2U);
    EXPECT_EQ(ranked[0].doc_id, 1U);
    EXPECT_EQ(ranked[1].doc_id, 2U);
    EXPECT_NEAR(ranked[0].score, expected_d1, 1e-9);
    EXPECT_NEAR(ranked[1].score, expected_d2, 1e-9);
    EXPECT_GT(ranked[0].score, ranked[1].score);
}

TEST(RankingTest, WeightsRareTermsHigherAndBreaksTiesDeterministically) {
    crawlscope::InvertedIndex idx(false);
    idx.index_document({20, "https://a.test/20", "D20", "common term alpha"});
    idx.index_document({10, "https://a.test/10", "D10", "common term beta"});
    idx.index_document({30, "https://a.test/30", "D30", "common rare"});

    auto tie_ranked = crawlscope::Ranker::rank(
        idx,
        {"common"},
        {20, 10},
        crawlscope::RankingMode::BM25
    );
    ASSERT_EQ(tie_ranked.size(), 2U);
    EXPECT_DOUBLE_EQ(tie_ranked[0].score, tie_ranked[1].score);
    EXPECT_EQ(tie_ranked[0].doc_id, 10U);
    EXPECT_EQ(tie_ranked[1].doc_id, 20U);

    auto rare_vs_common = crawlscope::Ranker::rank(
        idx,
        {"common", "rare"},
        {10, 30},
        crawlscope::RankingMode::BM25
    );
    ASSERT_EQ(rare_vs_common.size(), 2U);
    EXPECT_EQ(rare_vs_common[0].doc_id, 30U);
    EXPECT_GT(
        crawlscope::Ranker::bm25_idf(3, 1),
        crawlscope::Ranker::bm25_idf(3, 3)
    );
}

TEST(RankingTest, BoostsTitleAndHeadingMatchesAndExposesScoreExplanation) {
    crawlscope::InvertedIndex idx(false);
    idx.index_document({
        1,
        "https://a.test/1",
        "Database Internals",
        "react hooks state management guide",
        0,
        "Introduction Setup"
    });
    idx.index_document({
        2,
        "https://a.test/2",
        "React Hooks",
        "react hooks state management guide",
        0,
        "Hooks API"
    });

    auto temp_path = (std::filesystem::temp_directory_path() / "crawlscope_field_idx.csidx").string();
    idx.save_to_file(temp_path);
    auto reloaded = crawlscope::InvertedIndex::load_from_file(temp_path);
    std::filesystem::remove(temp_path);

    crawlscope::QueryEngine engine(reloaded);
    crawlscope::QueryOptions opts;
    opts.ranking_mode = crawlscope::RankingMode::BM25_COMBINED;
    opts.include_explanation = true;

    auto res = engine.search("react hooks", opts);
    ASSERT_EQ(res.hits.size(), 2U);
    EXPECT_EQ(res.hits[0].doc_id, 2U);
    EXPECT_GT(res.hits[0].score, res.hits[1].score);
    ASSERT_TRUE(res.hits[0].explanation.has_value());
    EXPECT_GT(res.hits[0].explanation->title_score, 0.0);
    EXPECT_GT(res.hits[0].explanation->headings_score, 0.0);
    EXPECT_NEAR(
        res.hits[0].explanation->total_score,
        res.hits[0].explanation->body_score +
            res.hits[0].explanation->title_score +
            res.hits[0].explanation->headings_score +
            res.hits[0].explanation->pagerank_score,
        1e-9
    );
}

TEST(PageRankTest, ConvergesWithDanglingNodesAndBoostsAuthority) {
    crawlscope::LinkGraph graph;
    graph.add_edge(1, 3);
    graph.add_edge(2, 3);
    graph.add_edge(4, 3);
    graph.add_edge(3, 1);
    graph.add_node(5);

    auto pr = crawlscope::PageRankCalculator::compute(graph);
    EXPECT_TRUE(pr.converged);
    EXPECT_GT(pr.iterations, 0U);

    double sum = 0.0;
    for (const auto& [id, score] : pr.raw_scores) {
        sum += score;
    }
    EXPECT_NEAR(sum, 1.0, 1e-6);
    EXPECT_GT(pr.raw_scores.at(3), pr.raw_scores.at(1));
    EXPECT_GT(pr.raw_scores.at(1), pr.raw_scores.at(5));
    EXPECT_DOUBLE_EQ(pr.normalized_scores.at(3), 1.0);
}

TEST(EvaluationTest, ComputesNdcgPrecisionRecallAndComparesRankers) {
    crawlscope::InvertedIndex idx(false);
    idx.index_document({
        1,
        "https://docs.test/1",
        "JavaScript Promises",
        "javascript promises async await guide with clean examples",
        0,
        "Promises Overview"
    });
    idx.index_document({
        2,
        "https://docs.test/2",
        "Changelog",
        "promises promises promises minor note unrelated filler text words extra",
        0,
        "Notes"
    });
    idx.index_document({
        3,
        "https://docs.test/3",
        "Async Guide",
        "javascript async patterns and promises",
        0,
        "Async"
    });

    crawlscope::JudgedQuery judged{
        .query = "javascript promises",
        .relevance_grades = {{1, 3}, {3, 2}, {2, 0}}
    };

    crawlscope::QueryEngine engine(idx);

    crawlscope::QueryOptions combined_opts;
    combined_opts.ranking_mode = crawlscope::RankingMode::BM25_COMBINED;
    auto combined_res = engine.search(judged.query, combined_opts);

    std::vector<uint64_t> ranked_ids;
    for (const auto& hit : combined_res.hits) {
        ranked_ids.push_back(hit.doc_id);
    }

    auto summary = crawlscope::RelevanceEvaluator::summarize({{judged, ranked_ids}}, 10);
    EXPECT_DOUBLE_EQ(summary.mean_ndcg, 1.0);
    EXPECT_DOUBLE_EQ(summary.mean_precision, 1.0);
    EXPECT_DOUBLE_EQ(summary.mean_recall, 1.0);

    double imperfect = crawlscope::RelevanceEvaluator::ndcg_at_k({2, 3, 1}, judged.relevance_grades, 10);
    EXPECT_LT(imperfect, 1.0);
    EXPECT_GT(imperfect, 0.0);
}
