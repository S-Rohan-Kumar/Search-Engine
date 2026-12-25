#include "crawlscope/query_engine.hpp"
#include <algorithm>
#include <cctype>
#include <unordered_map>

namespace crawlscope {

namespace {

std::string to_lower_str(std::string_view sv) {
    std::string out;
    out.reserve(sv.size());
    for (char ch : sv) {
        out += static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
    }
    return out;
}

std::vector<uint64_t> extract_doc_ids(const std::vector<Posting>& postings) {
    std::vector<uint64_t> ids;
    ids.reserve(postings.size());
    for (const auto& p : postings) {
        ids.push_back(p.doc_id);
    }
    return ids;
}

const Posting* find_posting_for_doc(const std::vector<Posting>& postings, uint64_t doc_id) {
    auto it = std::lower_bound(
        postings.begin(),
        postings.end(),
        doc_id,
        [](const Posting& p, uint64_t target) { return p.doc_id < target; }
    );
    if (it != postings.end() && it->doc_id == doc_id) {
        return &(*it);
    }
    return nullptr;
}

void collect_positive_terms(const QueryNode& node, std::vector<std::string>& out) {
    switch (node.type) {
        case QueryNodeType::TERM:
        case QueryNodeType::PHRASE:
            out.push_back(node.value);
            break;
        case QueryNodeType::AND:
        case QueryNodeType::OR:
            if (node.left) {
                collect_positive_terms(*node.left, out);
            }
            if (node.right) {
                collect_positive_terms(*node.right, out);
            }
            break;
        case QueryNodeType::NOT:
        case QueryNodeType::DOMAIN_FILTER:
        case QueryNodeType::EMPTY:
            break;
    }
}

}

QueryEngine::QueryEngine(const InvertedIndex& index) : index_(index) {}

std::vector<uint64_t> QueryEngine::intersect_sorted(
    const std::vector<uint64_t>& a,
    const std::vector<uint64_t>& b
) {
    std::vector<uint64_t> out;
    out.reserve(std::min(a.size(), b.size()));
    std::size_t i = 0;
    std::size_t j = 0;

    while (i < a.size() && j < b.size()) {
        if (a[i] == b[j]) {
            out.push_back(a[i]);
            ++i;
            ++j;
        } else if (a[i] < b[j]) {
            ++i;
        } else {
            ++j;
        }
    }

    return out;
}

std::vector<uint64_t> QueryEngine::union_sorted(
    const std::vector<uint64_t>& a,
    const std::vector<uint64_t>& b
) {
    std::vector<uint64_t> out;
    out.reserve(a.size() + b.size());
    std::size_t i = 0;
    std::size_t j = 0;

    while (i < a.size() && j < b.size()) {
        if (a[i] < b[j]) {
            out.push_back(a[i++]);
        } else if (b[j] < a[i]) {
            out.push_back(b[j++]);
        } else {
            out.push_back(a[i]);
            ++i;
            ++j;
        }
    }

    while (i < a.size()) {
        out.push_back(a[i++]);
    }
    while (j < b.size()) {
        out.push_back(b[j++]);
    }

    return out;
}

std::vector<uint64_t> QueryEngine::difference_sorted(
    const std::vector<uint64_t>& a,
    const std::vector<uint64_t>& b
) {
    std::vector<uint64_t> out;
    out.reserve(a.size());
    std::size_t i = 0;
    std::size_t j = 0;

    while (i < a.size() && j < b.size()) {
        if (a[i] < b[j]) {
            out.push_back(a[i++]);
        } else if (b[j] < a[i]) {
            ++j;
        } else {
            ++i;
            ++j;
        }
    }

    while (i < a.size()) {
        out.push_back(a[i++]);
    }

    return out;
}

std::string QueryEngine::extract_host(std::string_view url) {
    std::size_t pos = url.find("://");
    std::size_t start = (pos == std::string_view::npos) ? 0 : pos + 3;
    std::size_t end = url.find_first_of(":/?#", start);
    std::size_t at_pos = url.find('@', start);
    if (at_pos != std::string_view::npos && (end == std::string_view::npos || at_pos < end)) {
        start = at_pos + 1;
    }
    std::string_view host = (end == std::string_view::npos)
        ? url.substr(start)
        : url.substr(start, end - start);
    return to_lower_str(host);
}

bool QueryEngine::host_matches_domain(
    std::string_view host,
    std::string_view domain,
    bool include_subdomains
) {
    std::string h = to_lower_str(host);
    std::string d = to_lower_str(domain);
    if (d.empty() || h.empty()) {
        return false;
    }
    if (h == d) {
        return true;
    }
    if (!include_subdomains || h.size() <= d.size() + 1) {
        return false;
    }
    return h.compare(h.size() - d.size(), d.size(), d) == 0 && h[h.size() - d.size() - 1] == '.';
}

std::vector<uint64_t> QueryEngine::evaluate_term(std::string_view raw_term) const {
    auto tokens = index_.tokenizer().tokenize_indexed(raw_term);
    if (tokens.empty()) {
        return {};
    }

    std::vector<uint64_t> result = extract_doc_ids(index_.get_postings(tokens[0].term));
    for (std::size_t i = 1; i < tokens.size() && !result.empty(); ++i) {
        result = intersect_sorted(result, extract_doc_ids(index_.get_postings(tokens[i].term)));
    }
    return result;
}

std::vector<uint64_t> QueryEngine::evaluate_phrase(std::string_view raw_phrase) const {
    auto indexed_tokens = index_.tokenizer().tokenize_indexed(raw_phrase);
    if (indexed_tokens.empty()) {
        return {};
    }

    if (indexed_tokens.size() == 1) {
        return extract_doc_ids(index_.get_postings(indexed_tokens[0].term));
    }

    const auto& first_postings = index_.get_postings(indexed_tokens[0].term);
    std::vector<uint64_t> candidates = extract_doc_ids(first_postings);

    for (std::size_t i = 1; i < indexed_tokens.size() && !candidates.empty(); ++i) {
        candidates = intersect_sorted(
            candidates,
            extract_doc_ids(index_.get_postings(indexed_tokens[i].term))
        );
    }

    if (candidates.empty()) {
        return {};
    }

    uint32_t base_offset = indexed_tokens[0].position;
    std::vector<uint64_t> matches;
    matches.reserve(candidates.size());

    for (uint64_t doc_id : candidates) {
        const Posting* first_p = find_posting_for_doc(first_postings, doc_id);
        if (!first_p) {
            continue;
        }

        std::vector<const Posting*> rest_postings;
        rest_postings.reserve(indexed_tokens.size() - 1);
        for (std::size_t i = 1; i < indexed_tokens.size(); ++i) {
            rest_postings.push_back(
                find_posting_for_doc(index_.get_postings(indexed_tokens[i].term), doc_id)
            );
        }

        bool doc_matched = false;
        for (uint32_t start_pos : first_p->positions) {
            bool all_found = true;
            for (std::size_t i = 1; i < indexed_tokens.size(); ++i) {
                const Posting* p = rest_postings[i - 1];
                uint32_t expected_pos = start_pos + (indexed_tokens[i].position - base_offset);
                if (!p || !std::binary_search(p->positions.begin(), p->positions.end(), expected_pos)) {
                    all_found = false;
                    break;
                }
            }
            if (all_found) {
                doc_matched = true;
                break;
            }
        }

        if (doc_matched) {
            matches.push_back(doc_id);
        }
    }

    return matches;
}

std::vector<uint64_t> QueryEngine::evaluate_domain(
    std::string_view domain,
    bool include_subdomains
) const {
    auto all_ids = index_.all_document_ids();
    std::vector<uint64_t> matches;
    for (uint64_t doc_id : all_ids) {
        const auto* meta = index_.get_document(doc_id);
        if (meta && host_matches_domain(extract_host(meta->url), domain, include_subdomains)) {
            matches.push_back(doc_id);
        }
    }
    return matches;
}

std::vector<uint64_t> QueryEngine::evaluate_node(const QueryNode& node) const {
    switch (node.type) {
        case QueryNodeType::EMPTY:
            return {};
        case QueryNodeType::TERM:
            return evaluate_term(node.value);
        case QueryNodeType::PHRASE:
            return evaluate_phrase(node.value);
        case QueryNodeType::DOMAIN_FILTER:
            return evaluate_domain(node.value, true);
        case QueryNodeType::NOT:
            if (!node.left) {
                return {};
            }
            return difference_sorted(index_.all_document_ids(), evaluate_node(*node.left));
        case QueryNodeType::AND:
            if (!node.left || !node.right) {
                return {};
            }
            if (node.right->type == QueryNodeType::NOT && node.right->left) {
                auto left_ids = evaluate_node(*node.left);
                if (left_ids.empty()) {
                    return {};
                }
                return difference_sorted(left_ids, evaluate_node(*node.right->left));
            }
            if (node.left->type == QueryNodeType::NOT && node.left->left) {
                auto right_ids = evaluate_node(*node.right);
                if (right_ids.empty()) {
                    return {};
                }
                return difference_sorted(right_ids, evaluate_node(*node.left->left));
            }
            {
                auto left_ids = evaluate_node(*node.left);
                if (left_ids.empty()) {
                    return {};
                }
                return intersect_sorted(left_ids, evaluate_node(*node.right));
            }
        case QueryNodeType::OR:
            if (!node.left || !node.right) {
                return {};
            }
            return union_sorted(evaluate_node(*node.left), evaluate_node(*node.right));
    }
    return {};
}

SearchResponse QueryEngine::search(std::string_view query, const QueryOptions& options) const {
    SearchResponse response;
    response.offset = options.offset;
    response.limit = options.limit;

    auto ast = QueryParser::parse(query);
    if (!ast || ast->type == QueryNodeType::EMPTY) {
        return response;
    }

    auto candidates = evaluate_node(*ast);

    if (options.domain_filter || options.min_fetched_at || options.max_fetched_at) {
        std::vector<uint64_t> filtered;
        filtered.reserve(candidates.size());
        for (uint64_t doc_id : candidates) {
            const auto* meta = index_.get_document(doc_id);
            if (!meta) {
                continue;
            }
            if (
                options.domain_filter &&
                !host_matches_domain(
                    extract_host(meta->url),
                    *options.domain_filter,
                    options.include_subdomains
                )
            ) {
                continue;
            }
            if (options.min_fetched_at && meta->fetched_at < *options.min_fetched_at) {
                continue;
            }
            if (options.max_fetched_at && meta->fetched_at > *options.max_fetched_at) {
                continue;
            }
            filtered.push_back(doc_id);
        }
        candidates = std::move(filtered);
    }

    std::vector<std::string> positive_terms;
    collect_positive_terms(*ast, positive_terms);

    auto ranked = Ranker::rank(
        index_,
        positive_terms,
        candidates,
        options.ranking_mode,
        options.ranking_config,
        options.pagerank_scores
    );

    response.total_hits = ranked.size();
    response.matching_doc_ids = std::move(candidates);

    if (options.offset < ranked.size() && options.limit > 0) {
        std::size_t end = std::min(ranked.size(), options.offset + options.limit);
        response.hits.reserve(end - options.offset);
        for (std::size_t i = options.offset; i < end; ++i) {
            const auto& r = ranked[i];
            const auto* meta = index_.get_document(r.doc_id);
            if (meta) {
                SearchHit hit{
                    .doc_id = meta->doc_id,
                    .url = meta->url,
                    .title = meta->title,
                    .fetched_at = meta->fetched_at,
                    .score = r.score,
                    .explanation = options.include_explanation
                        ? std::optional<ScoreExplanation>(r.explanation)
                        : std::nullopt
                };
                response.hits.push_back(std::move(hit));
            }
        }
    }

    return response;
}

}
