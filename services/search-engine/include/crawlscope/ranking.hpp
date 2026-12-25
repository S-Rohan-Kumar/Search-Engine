#pragma once

#include "crawlscope/inverted_index.hpp"
#include <cstdint>
#include <string>
#include <unordered_map>
#include <vector>

namespace crawlscope {

enum class RankingMode {
    DOC_ID,
    TF_IDF,
    BM25,
    BM25_COMBINED
};

struct RankingConfig {
    double k1 = 1.2;
    double b = 0.75;
    double body_weight = 1.0;
    double title_weight = 2.0;
    double headings_weight = 1.5;
    double pagerank_weight = 0.5;
};

struct TermScoreContribution {
    std::string term;
    std::string field;
    uint32_t tf = 0;
    uint64_t df = 0;
    double idf = 0.0;
    uint32_t doc_length = 0;
    double avg_doc_length = 0.0;
    double score = 0.0;
};

struct ScoreExplanation {
    double total_score = 0.0;
    double body_score = 0.0;
    double title_score = 0.0;
    double headings_score = 0.0;
    double pagerank_score = 0.0;
    std::vector<TermScoreContribution> terms;
};

struct RankedDoc {
    uint64_t doc_id = 0;
    double score = 0.0;
    ScoreExplanation explanation;
};

class Ranker {
public:
    static double tfidf_idf(uint64_t total_docs, uint64_t df);
    static double bm25_idf(uint64_t total_docs, uint64_t df);
    static double bm25_term_score(
        uint32_t tf,
        double idf,
        uint32_t doc_length,
        double avg_doc_length,
        double k1,
        double b
    );

    static std::vector<RankedDoc> rank(
        const InvertedIndex& index,
        const std::vector<std::string>& query_terms,
        const std::vector<uint64_t>& candidate_doc_ids,
        RankingMode mode,
        const RankingConfig& config = {},
        const std::unordered_map<uint64_t, double>* pagerank_scores = nullptr
    );
};

}
