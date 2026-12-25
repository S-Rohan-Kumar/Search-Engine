#pragma once

#include <cstdint>
#include <string>
#include <unordered_map>
#include <vector>

namespace crawlscope {

struct JudgedQuery {
    std::string query;
    std::unordered_map<uint64_t, uint32_t> relevance_grades;
};

struct QueryEvaluationResult {
    std::string query;
    double ndcg_at_k = 0.0;
    double precision_at_k = 0.0;
    double recall_at_k = 0.0;
};

struct EvaluationSummary {
    std::size_t k = 10;
    double mean_ndcg = 0.0;
    double mean_precision = 0.0;
    double mean_recall = 0.0;
    std::vector<QueryEvaluationResult> per_query;
};

class RelevanceEvaluator {
public:
    static double precision_at_k(
        const std::vector<uint64_t>& ranked_doc_ids,
        const std::unordered_map<uint64_t, uint32_t>& grades,
        std::size_t k,
        uint32_t min_relevant_grade = 1
    );

    static double recall_at_k(
        const std::vector<uint64_t>& ranked_doc_ids,
        const std::unordered_map<uint64_t, uint32_t>& grades,
        std::size_t k,
        uint32_t min_relevant_grade = 1
    );

    static double dcg_at_k(
        const std::vector<uint64_t>& ranked_doc_ids,
        const std::unordered_map<uint64_t, uint32_t>& grades,
        std::size_t k
    );

    static double ndcg_at_k(
        const std::vector<uint64_t>& ranked_doc_ids,
        const std::unordered_map<uint64_t, uint32_t>& grades,
        std::size_t k
    );

    static EvaluationSummary summarize(
        const std::vector<std::pair<JudgedQuery, std::vector<uint64_t>>>& runs,
        std::size_t k = 10
    );
};

}
