#pragma once

#include <cstdint>
#include <unordered_map>
#include <unordered_set>
#include <vector>

namespace crawlscope {

struct PageRankConfig {
    double damping_factor = 0.85;
    std::size_t max_iterations = 250;
    double tolerance = 1e-8;
};

struct PageRankResult {
    std::unordered_map<uint64_t, double> raw_scores;
    std::unordered_map<uint64_t, double> normalized_scores;
    std::size_t iterations = 0;
    bool converged = false;
};

class LinkGraph {
public:
    void add_node(uint64_t doc_id);
    void add_edge(uint64_t from_doc_id, uint64_t to_doc_id);

    std::size_t node_count() const;
    std::size_t out_degree(uint64_t doc_id) const;
    const std::vector<uint64_t>& nodes() const;
    const std::unordered_set<uint64_t>& outgoing(uint64_t doc_id) const;

private:
    std::vector<uint64_t> nodes_;
    std::unordered_set<uint64_t> node_set_;
    std::unordered_map<uint64_t, std::unordered_set<uint64_t>> outgoing_;
};

class PageRankCalculator {
public:
    static PageRankResult compute(const LinkGraph& graph, const PageRankConfig& config = {});
};

}
