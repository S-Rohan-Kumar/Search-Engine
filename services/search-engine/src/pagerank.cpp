#include "crawlscope/pagerank.hpp"
#include <algorithm>
#include <cmath>

namespace crawlscope {

void LinkGraph::add_node(uint64_t doc_id) {
    if (node_set_.insert(doc_id).second) {
        nodes_.push_back(doc_id);
    }
}

void LinkGraph::add_edge(uint64_t from_doc_id, uint64_t to_doc_id) {
    add_node(from_doc_id);
    add_node(to_doc_id);
    if (from_doc_id == to_doc_id) {
        return;
    }
    outgoing_[from_doc_id].insert(to_doc_id);
}

std::size_t LinkGraph::node_count() const {
    return nodes_.size();
}

std::size_t LinkGraph::out_degree(uint64_t doc_id) const {
    auto it = outgoing_.find(doc_id);
    if (it == outgoing_.end()) {
        return 0;
    }
    return it->second.size();
}

const std::vector<uint64_t>& LinkGraph::nodes() const {
    return nodes_;
}

const std::unordered_set<uint64_t>& LinkGraph::outgoing(uint64_t doc_id) const {
    static const std::unordered_set<uint64_t> empty;
    auto it = outgoing_.find(doc_id);
    if (it == outgoing_.end()) {
        return empty;
    }
    return it->second;
}

PageRankResult PageRankCalculator::compute(const LinkGraph& graph, const PageRankConfig& config) {
    PageRankResult result;
    std::vector<uint64_t> sorted_nodes = graph.nodes();
    std::sort(sorted_nodes.begin(), sorted_nodes.end());

    const std::size_t n = sorted_nodes.size();
    if (n == 0) {
        result.converged = true;
        return result;
    }

    std::unordered_map<uint64_t, std::size_t> id_to_idx;
    id_to_idx.reserve(n);
    for (std::size_t i = 0; i < n; ++i) {
        id_to_idx[sorted_nodes[i]] = i;
    }

    std::vector<std::vector<std::size_t>> out_adj(n);
    std::vector<std::size_t> dangling_indices;
    for (std::size_t i = 0; i < n; ++i) {
        const auto& targets = graph.outgoing(sorted_nodes[i]);
        if (targets.empty()) {
            dangling_indices.push_back(i);
        } else {
            out_adj[i].reserve(targets.size());
            for (uint64_t target_id : targets) {
                out_adj[i].push_back(id_to_idx[target_id]);
            }
        }
    }

    const double d = config.damping_factor;
    const double n_double = static_cast<double>(n);
    const double base_score = (1.0 - d) / n_double;

    std::vector<double> current(n, 1.0 / n_double);
    std::vector<double> next(n, 0.0);

    for (std::size_t iter = 1; iter <= config.max_iterations; ++iter) {
        double dangling_sum = 0.0;
        for (std::size_t idx : dangling_indices) {
            dangling_sum += current[idx];
        }

        const double shared_rank = base_score + (d * dangling_sum) / n_double;
        std::fill(next.begin(), next.end(), shared_rank);

        for (std::size_t i = 0; i < n; ++i) {
            const auto& targets = out_adj[i];
            if (targets.empty()) {
                continue;
            }
            const double contrib = d * (current[i] / static_cast<double>(targets.size()));
            for (std::size_t target_idx : targets) {
                next[target_idx] += contrib;
            }
        }

        double l1_diff = 0.0;
        for (std::size_t i = 0; i < n; ++i) {
            l1_diff += std::abs(next[i] - current[i]);
        }

        current.swap(next);
        result.iterations = iter;
        if (l1_diff <= config.tolerance) {
            result.converged = true;
            break;
        }
    }

    double max_score = 0.0;
    for (double s : current) {
        max_score = std::max(max_score, s);
    }

    for (std::size_t i = 0; i < n; ++i) {
        uint64_t doc_id = sorted_nodes[i];
        result.raw_scores[doc_id] = current[i];
        result.normalized_scores[doc_id] = max_score > 0.0 ? (current[i] / max_score) : 0.0;
    }

    return result;
}

}
