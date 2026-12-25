#include "crawlscope/ranking.hpp"
#include <algorithm>
#include <cmath>
#include <unordered_set>

namespace crawlscope {

namespace {

uint32_t find_tf_in_postings(const std::vector<Posting>& postings, uint64_t doc_id) {
    auto it = std::lower_bound(
        postings.begin(),
        postings.end(),
        doc_id,
        [](const Posting& p, uint64_t target) { return p.doc_id < target; }
    );
    if (it != postings.end() && it->doc_id == doc_id) {
        return it->term_frequency;
    }
    return 0;
}

std::vector<std::string> unique_normalized_terms(
    const InvertedIndex& index,
    const std::vector<std::string>& raw_terms
) {
    std::vector<std::string> unique;
    std::unordered_set<std::string> seen;

    for (const auto& raw : raw_terms) {
        for (const auto& tok : index.tokenizer().tokenize_indexed(raw)) {
            if (seen.insert(tok.term).second) {
                unique.push_back(tok.term);
            }
        }
    }
    return unique;
}

}

double Ranker::tfidf_idf(uint64_t total_docs, uint64_t df) {
    if (total_docs == 0) {
        return 0.0;
    }
    return std::log(static_cast<double>(total_docs) / (1.0 + static_cast<double>(df)));
}

double Ranker::bm25_idf(uint64_t total_docs, uint64_t df) {
    if (total_docs == 0 || df == 0) {
        return 0.0;
    }
    const double n = static_cast<double>(total_docs);
    const double d = static_cast<double>(df);
    return std::log(1.0 + (n - d + 0.5) / (d + 0.5));
}

double Ranker::bm25_term_score(
    uint32_t tf,
    double idf,
    uint32_t doc_length,
    double avg_doc_length,
    double k1,
    double b
) {
    if (tf == 0 || doc_length == 0 || avg_doc_length <= 0.0) {
        return 0.0;
    }
    const double tf_d = static_cast<double>(tf);
    const double dl_ratio = static_cast<double>(doc_length) / avg_doc_length;
    const double denom = tf_d + k1 * (1.0 - b + b * dl_ratio);
    if (denom <= 0.0) {
        return 0.0;
    }
    return idf * ((tf_d * (k1 + 1.0)) / denom);
}

std::vector<RankedDoc> Ranker::rank(
    const InvertedIndex& index,
    const std::vector<std::string>& query_terms,
    const std::vector<uint64_t>& candidate_doc_ids,
    RankingMode mode,
    const RankingConfig& config,
    const std::unordered_map<uint64_t, double>* pagerank_scores
) {
    std::vector<RankedDoc> ranked;
    ranked.reserve(candidate_doc_ids.size());

    if (mode == RankingMode::DOC_ID) {
        for (uint64_t doc_id : candidate_doc_ids) {
            ranked.push_back(RankedDoc{
                .doc_id = doc_id,
                .score = 0.0,
                .explanation = ScoreExplanation{}
            });
        }
        std::sort(
            ranked.begin(),
            ranked.end(),
            [](const RankedDoc& a, const RankedDoc& b) { return a.doc_id < b.doc_id; }
        );
        return ranked;
    }

    const auto terms = unique_normalized_terms(index, query_terms);
    const uint64_t total_docs = index.total_documents();
    const double avg_body_dl = index.average_document_length();
    const double avg_title_dl = index.average_title_length();
    const double avg_headings_dl = index.average_headings_length();

    for (uint64_t doc_id : candidate_doc_ids) {
        const auto* meta = index.get_document(doc_id);
        if (!meta) {
            continue;
        }

        ScoreExplanation expl;

        for (const auto& term : terms) {
            const auto& body_postings = index.get_postings(term);
            const uint64_t body_df = body_postings.size();
            const uint32_t body_tf = find_tf_in_postings(body_postings, doc_id);

            if (mode == RankingMode::TF_IDF) {
                if (body_tf > 0 && meta->doc_length > 0) {
                    const double tf = static_cast<double>(body_tf) / static_cast<double>(meta->doc_length);
                    const double idf = tfidf_idf(total_docs, body_df);
                    const double term_score = tf * idf;
                    expl.body_score += term_score;
                    expl.terms.push_back(TermScoreContribution{
                        .term = term,
                        .field = "body",
                        .tf = body_tf,
                        .df = body_df,
                        .idf = idf,
                        .doc_length = meta->doc_length,
                        .avg_doc_length = avg_body_dl,
                        .score = term_score
                    });
                }
                continue;
            }

            if (body_tf > 0) {
                const double idf = bm25_idf(total_docs, body_df);
                const double raw = bm25_term_score(
                    body_tf,
                    idf,
                    meta->doc_length,
                    avg_body_dl,
                    config.k1,
                    config.b
                );
                const double weighted = (mode == RankingMode::BM25_COMBINED)
                    ? raw * config.body_weight
                    : raw;
                expl.body_score += weighted;
                expl.terms.push_back(TermScoreContribution{
                    .term = term,
                    .field = "body",
                    .tf = body_tf,
                    .df = body_df,
                    .idf = idf,
                    .doc_length = meta->doc_length,
                    .avg_doc_length = avg_body_dl,
                    .score = weighted
                });
            }

            if (mode == RankingMode::BM25_COMBINED) {
                const auto& title_postings = index.get_title_postings(term);
                const uint64_t title_df = title_postings.size();
                const uint32_t title_tf = find_tf_in_postings(title_postings, doc_id);
                if (title_tf > 0) {
                    const double idf = bm25_idf(total_docs, title_df);
                    const double weighted = bm25_term_score(
                        title_tf,
                        idf,
                        meta->title_length,
                        avg_title_dl,
                        config.k1,
                        config.b
                    ) * config.title_weight;
                    expl.title_score += weighted;
                    expl.terms.push_back(TermScoreContribution{
                        .term = term,
                        .field = "title",
                        .tf = title_tf,
                        .df = title_df,
                        .idf = idf,
                        .doc_length = meta->title_length,
                        .avg_doc_length = avg_title_dl,
                        .score = weighted
                    });
                }

                const auto& headings_postings = index.get_headings_postings(term);
                const uint64_t headings_df = headings_postings.size();
                const uint32_t headings_tf = find_tf_in_postings(headings_postings, doc_id);
                if (headings_tf > 0) {
                    const double idf = bm25_idf(total_docs, headings_df);
                    const double weighted = bm25_term_score(
                        headings_tf,
                        idf,
                        meta->headings_length,
                        avg_headings_dl,
                        config.k1,
                        config.b
                    ) * config.headings_weight;
                    expl.headings_score += weighted;
                    expl.terms.push_back(TermScoreContribution{
                        .term = term,
                        .field = "headings",
                        .tf = headings_tf,
                        .df = headings_df,
                        .idf = idf,
                        .doc_length = meta->headings_length,
                        .avg_doc_length = avg_headings_dl,
                        .score = weighted
                    });
                }
            }
        }

        if (mode == RankingMode::BM25_COMBINED && pagerank_scores != nullptr) {
            auto pr_it = pagerank_scores->find(doc_id);
            if (pr_it != pagerank_scores->end()) {
                expl.pagerank_score = pr_it->second * config.pagerank_weight;
            }
        }

        expl.total_score = expl.body_score + expl.title_score + expl.headings_score + expl.pagerank_score;

        ranked.push_back(RankedDoc{
            .doc_id = doc_id,
            .score = expl.total_score,
            .explanation = std::move(expl)
        });
    }

    std::sort(
        ranked.begin(),
        ranked.end(),
        [](const RankedDoc& a, const RankedDoc& b) {
            if (a.score != b.score) {
                return a.score > b.score;
            }
            return a.doc_id < b.doc_id;
        }
    );

    return ranked;
}

}
