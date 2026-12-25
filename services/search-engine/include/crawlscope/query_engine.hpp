#pragma once

#include "crawlscope/inverted_index.hpp"
#include "crawlscope/query_parser.hpp"
#include "crawlscope/ranking.hpp"
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <unordered_map>
#include <vector>

namespace crawlscope {

struct QueryOptions {
    std::size_t offset = 0;
    std::size_t limit = 10;
    std::optional<std::string> domain_filter;
    bool include_subdomains = true;
    std::optional<uint64_t> min_fetched_at;
    std::optional<uint64_t> max_fetched_at;
    RankingMode ranking_mode = RankingMode::BM25;
    RankingConfig ranking_config;
    const std::unordered_map<uint64_t, double>* pagerank_scores = nullptr;
    bool include_explanation = false;
};

struct SearchHit {
    uint64_t doc_id;
    std::string url;
    std::string title;
    uint64_t fetched_at;
    double score = 0.0;
    std::optional<ScoreExplanation> explanation;
};

struct SearchResponse {
    std::size_t total_hits = 0;
    std::size_t offset = 0;
    std::size_t limit = 10;
    std::vector<uint64_t> matching_doc_ids;
    std::vector<SearchHit> hits;
};

class QueryEngine {
public:
    explicit QueryEngine(const InvertedIndex& index);

    SearchResponse search(std::string_view query, const QueryOptions& options = {}) const;

    static std::vector<uint64_t> intersect_sorted(
        const std::vector<uint64_t>& a,
        const std::vector<uint64_t>& b
    );
    static std::vector<uint64_t> union_sorted(
        const std::vector<uint64_t>& a,
        const std::vector<uint64_t>& b
    );
    static std::vector<uint64_t> difference_sorted(
        const std::vector<uint64_t>& a,
        const std::vector<uint64_t>& b
    );
    static std::string extract_host(std::string_view url);
    static bool host_matches_domain(
        std::string_view host,
        std::string_view domain,
        bool include_subdomains
    );

private:
    const InvertedIndex& index_;

    std::vector<uint64_t> evaluate_node(const QueryNode& node) const;
    std::vector<uint64_t> evaluate_term(std::string_view raw_term) const;
    std::vector<uint64_t> evaluate_phrase(std::string_view raw_phrase) const;
    std::vector<uint64_t> evaluate_domain(std::string_view domain, bool include_subdomains) const;
};

}
