#include "crawlscope/evaluation.hpp"
#include <algorithm>
#include <cmath>

namespace crawlscope {

double RelevanceEvaluator::precision_at_k(
    const std::vector<uint64_t>& ranked_doc_ids,
    const std::unordered_map<uint64_t, uint32_t>& grades,
    std::size_t k,
    uint32_t min_relevant_grade
) {
    if (k == 0 || ranked_doc_ids.empty()) {
        return 0.0;
    }
    const std::size_t limit = std::min(k, ranked_doc_ids.size());
    std::size_t relevant = 0;
    for (std::size_t i = 0; i < limit; ++i) {
        auto it = grades.find(ranked_doc_ids[i]);
        if (it != grades.end() && it->second >= min_relevant_grade) {
            ++relevant;
        }
    }
    return static_cast<double>(relevant) / static_cast<double>(limit);
}

double RelevanceEvaluator::recall_at_k(
    const std::vector<uint64_t>& ranked_doc_ids,
    const std::unordered_map<uint64_t, uint32_t>& grades,
    std::size_t k,
    uint32_t min_relevant_grade
) {
    std::size_t total_relevant = 0;
    for (const auto& [doc_id, grade] : grades) {
        if (grade >= min_relevant_grade) {
            ++total_relevant;
        }
    }
    if (total_relevant == 0 || k == 0) {
        return 0.0;
    }

    const std::size_t limit = std::min(k, ranked_doc_ids.size());
    std::size_t retrieved_relevant = 0;
    for (std::size_t i = 0; i < limit; ++i) {
        auto it = grades.find(ranked_doc_ids[i]);
        if (it != grades.end() && it->second >= min_relevant_grade) {
            ++retrieved_relevant;
        }
    }
    return static_cast<double>(retrieved_relevant) / static_cast<double>(total_relevant);
}

double RelevanceEvaluator::dcg_at_k(
    const std::vector<uint64_t>& ranked_doc_ids,
    const std::unordered_map<uint64_t, uint32_t>& grades,
    std::size_t k
) {
    if (k == 0 || ranked_doc_ids.empty()) {
        return 0.0;
    }
    const std::size_t limit = std::min(k, ranked_doc_ids.size());
    double dcg = 0.0;
    for (std::size_t i = 0; i < limit; ++i) {
        auto it = grades.find(ranked_doc_ids[i]);
        uint32_t rel = (it != grades.end()) ? it->second : 0;
        if (rel > 0) {
            double gain = std::pow(2.0, static_cast<double>(rel)) - 1.0;
            double discount = std::log2(static_cast<double>(i) + 2.0);
            dcg += gain / discount;
        }
    }
    return dcg;
}

double RelevanceEvaluator::ndcg_at_k(
    const std::vector<uint64_t>& ranked_doc_ids,
    const std::unordered_map<uint64_t, uint32_t>& grades,
    std::size_t k
) {
    if (k == 0 || grades.empty()) {
        return 0.0;
    }

    std::vector<uint32_t> ideal_grades;
    ideal_grades.reserve(grades.size());
    for (const auto& [doc_id, grade] : grades) {
        if (grade > 0) {
            ideal_grades.push_back(grade);
        }
    }
    if (ideal_grades.empty()) {
        return 0.0;
    }

    std::sort(ideal_grades.begin(), ideal_grades.end(), std::greater<uint32_t>());
    const std::size_t limit = std::min(k, ideal_grades.size());
    double idcg = 0.0;
    for (std::size_t i = 0; i < limit; ++i) {
        double gain = std::pow(2.0, static_cast<double>(ideal_grades[i])) - 1.0;
        double discount = std::log2(static_cast<double>(i) + 2.0);
        idcg += gain / discount;
    }

    if (idcg <= 0.0) {
        return 0.0;
    }

    return dcg_at_k(ranked_doc_ids, grades, k) / idcg;
}

EvaluationSummary RelevanceEvaluator::summarize(
    const std::vector<std::pair<JudgedQuery, std::vector<uint64_t>>>& runs,
    std::size_t k
) {
    EvaluationSummary summary;
    summary.k = k;
    if (runs.empty()) {
        return summary;
    }

    double sum_ndcg = 0.0;
    double sum_prec = 0.0;
    double sum_rec = 0.0;

    for (const auto& [judged, ranked_ids] : runs) {
        QueryEvaluationResult res;
        res.query = judged.query;
        res.ndcg_at_k = ndcg_at_k(ranked_ids, judged.relevance_grades, k);
        res.precision_at_k = precision_at_k(ranked_ids, judged.relevance_grades, k);
        res.recall_at_k = recall_at_k(ranked_ids, judged.relevance_grades, k);

        sum_ndcg += res.ndcg_at_k;
        sum_prec += res.precision_at_k;
        sum_rec += res.recall_at_k;
        summary.per_query.push_back(std::move(res));
    }

    const double count = static_cast<double>(runs.size());
    summary.mean_ndcg = sum_ndcg / count;
    summary.mean_precision = sum_prec / count;
    summary.mean_recall = sum_rec / count;
    return summary;
}

}
