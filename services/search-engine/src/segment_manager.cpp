#include "crawlscope/segment_manager.hpp"
#include "crawlscope/query_parser.hpp"
#include "crawlscope/ranking.hpp"
#include <algorithm>
#include <cstdio>
#include <fstream>
#include <iomanip>
#include <sstream>
#include <stdexcept>
#include <unordered_map>

namespace crawlscope {

namespace {

std::string format_segment_name(uint64_t segment_id) {
    std::ostringstream oss;
    oss << "seg_" << std::setw(6) << std::setfill('0') << segment_id << ".csidx";
    return oss.str();
}

uint32_t find_tf(const std::vector<Posting>& postings, uint64_t doc_id) {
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

uint64_t count_live_postings(
    const std::vector<Posting>& postings,
    const std::unordered_set<uint64_t>& tombstones
) {
    uint64_t count = 0;
    for (const auto& p : postings) {
        if (tombstones.count(p.doc_id) == 0) {
            ++count;
        }
    }
    return count;
}

void collect_positive_query_terms(const QueryNode& node, std::vector<std::string>& out) {
    switch (node.type) {
        case QueryNodeType::TERM:
        case QueryNodeType::PHRASE:
            out.push_back(node.value);
            break;
        case QueryNodeType::AND:
        case QueryNodeType::OR:
            if (node.left) {
                collect_positive_query_terms(*node.left, out);
            }
            if (node.right) {
                collect_positive_query_terms(*node.right, out);
            }
            break;
        case QueryNodeType::NOT:
        case QueryNodeType::DOMAIN_FILTER:
        case QueryNodeType::EMPTY:
            break;
    }
}

}

uint64_t IndexSnapshot::live_document_count() const {
    uint64_t total = 0;
    for (const auto& seg : segments) {
        uint64_t seg_total = seg.index->total_documents();
        uint64_t dead = 0;
        for (uint64_t tomb_id : seg.tombstones) {
            if (seg.index->get_document(tomb_id) != nullptr) {
                ++dead;
            }
        }
        if (seg_total >= dead) {
            total += (seg_total - dead);
        }
    }
    return total;
}

std::size_t IndexSnapshot::segment_count() const {
    return segments.size();
}

bool IndexSnapshot::contains_segment_file(std::string_view filename) const {
    for (const auto& seg : segments) {
        if (seg.filename == filename) {
            return true;
        }
    }
    return false;
}

SegmentManager::SegmentManager(
    std::filesystem::path index_dir,
    bool remove_stop_words
)
    : index_dir_(std::move(index_dir)),
      manifest_path_(index_dir_ / "manifest.csmf"),
      remove_stop_words_(remove_stop_words) {
    std::filesystem::create_directories(index_dir_);
    if (std::filesystem::exists(manifest_path_)) {
        load_from_disk();
    } else {
        auto initial = std::make_shared<IndexSnapshot>();
        initial->version = 0;
        current_snapshot_ = initial;
        write_manifest_atomic(*initial);
    }
}

std::string SegmentManager::make_segment_filename(uint64_t segment_id) const {
    return format_segment_name(segment_id);
}

void SegmentManager::load_from_disk() {
    std::ifstream in(manifest_path_);
    if (!in.is_open()) {
        throw std::runtime_error("Failed to open manifest: " + manifest_path_.string());
    }

    std::string header;
    uint32_t format_ver = 0;
    if (!(in >> header >> format_ver) || header != "CSMF" || format_ver != 1) {
        throw std::runtime_error("Invalid manifest header");
    }

    std::string label;
    uint64_t version = 0;
    uint64_t next_id = 1;
    int stop_words_flag = 1;
    std::size_t seg_count = 0;

    if (!(in >> label >> version) || label != "version") {
        throw std::runtime_error("Corrupted manifest version field");
    }
    if (!(in >> label >> next_id) || label != "next_segment_id") {
        throw std::runtime_error("Corrupted manifest next_segment_id field");
    }
    if (!(in >> label >> stop_words_flag) || label != "remove_stop_words") {
        throw std::runtime_error("Corrupted manifest remove_stop_words field");
    }
    if (!(in >> label >> seg_count) || label != "segment_count") {
        throw std::runtime_error("Corrupted manifest segment_count field");
    }

    remove_stop_words_ = (stop_words_flag != 0);
    next_segment_id_ = next_id;

    auto loaded_snapshot = std::make_shared<IndexSnapshot>();
    loaded_snapshot->version = version;
    loaded_snapshot->segments.reserve(seg_count);

    for (std::size_t i = 0; i < seg_count; ++i) {
        uint64_t seg_id = 0;
        std::string filename;
        std::size_t tomb_count = 0;
        if (!(in >> seg_id >> filename >> tomb_count)) {
            throw std::runtime_error("Corrupted segment entry in manifest");
        }

        std::unordered_set<uint64_t> tombstones;
        for (std::size_t t = 0; t < tomb_count; ++t) {
            uint64_t doc_id = 0;
            if (!(in >> doc_id)) {
                throw std::runtime_error("Corrupted tombstone entry in manifest");
            }
            tombstones.insert(doc_id);
        }

        auto seg_path = (index_dir_ / filename).string();
        auto loaded_index = std::make_shared<InvertedIndex>(InvertedIndex::load_from_file(seg_path));
        loaded_snapshot->segments.push_back(LoadedSegment{
            .segment_id = seg_id,
            .filename = std::move(filename),
            .index = std::move(loaded_index),
            .tombstones = std::move(tombstones)
        });
    }

    current_snapshot_ = std::move(loaded_snapshot);
}

void SegmentManager::write_manifest_atomic(const IndexSnapshot& snapshot) const {
    auto tmp_path = index_dir_ / "manifest.csmf.tmp";
    {
        std::ofstream out(tmp_path, std::ios::trunc);
        if (!out.is_open()) {
            throw std::runtime_error("Failed to open temp manifest for writing");
        }
        out << "CSMF 1\n";
        out << "version " << snapshot.version << "\n";
        out << "next_segment_id " << next_segment_id_ << "\n";
        out << "remove_stop_words " << (remove_stop_words_ ? 1 : 0) << "\n";
        out << "segment_count " << snapshot.segments.size() << "\n";

        for (const auto& seg : snapshot.segments) {
            out << seg.segment_id << " " << seg.filename << " " << seg.tombstones.size();
            std::vector<uint64_t> sorted_tombs(seg.tombstones.begin(), seg.tombstones.end());
            std::sort(sorted_tombs.begin(), sorted_tombs.end());
            for (uint64_t tid : sorted_tombs) {
                out << " " << tid;
            }
            out << "\n";
        }

        out.flush();
        if (!out.good()) {
            throw std::runtime_error("Failed writing temp manifest");
        }
    }

    std::filesystem::rename(tmp_path, manifest_path_);
}

uint64_t SegmentManager::publish_segment(const std::vector<DocumentInput>& docs) {
    if (docs.empty()) {
        std::lock_guard<std::mutex> lock(mutex_);
        return current_snapshot_->version;
    }

    auto built_index = std::make_shared<InvertedIndex>(remove_stop_words_);
    std::unordered_set<uint64_t> incoming_ids;
    incoming_ids.reserve(docs.size());

    for (const auto& doc : docs) {
        built_index->index_document(doc);
        incoming_ids.insert(doc.doc_id);
    }

    std::lock_guard<std::mutex> lock(mutex_);
    const uint64_t new_seg_id = next_segment_id_++;
    const std::string filename = make_segment_filename(new_seg_id);
    const auto final_path = index_dir_ / filename;
    const auto tmp_path = index_dir_ / (filename + ".tmp");

    built_index->save_to_file(tmp_path.string());
    (void)InvertedIndex::load_from_file(tmp_path.string());
    std::filesystem::rename(tmp_path, final_path);

    auto next_snapshot = std::make_shared<IndexSnapshot>();
    next_snapshot->version = current_snapshot_->version + 1;
    next_snapshot->segments.reserve(current_snapshot_->segments.size() + 1);

    for (const auto& existing_seg : current_snapshot_->segments) {
        LoadedSegment copy = existing_seg;
        for (uint64_t doc_id : incoming_ids) {
            if (copy.index->get_document(doc_id) != nullptr) {
                copy.tombstones.insert(doc_id);
            }
        }
        next_snapshot->segments.push_back(std::move(copy));
    }

    next_snapshot->segments.push_back(LoadedSegment{
        .segment_id = new_seg_id,
        .filename = filename,
        .index = std::move(built_index),
        .tombstones = {}
    });

    write_manifest_atomic(*next_snapshot);
    current_snapshot_ = next_snapshot;
    return next_snapshot->version;
}

uint64_t SegmentManager::delete_document(uint64_t doc_id) {
    return delete_documents({doc_id});
}

uint64_t SegmentManager::delete_documents(const std::vector<uint64_t>& doc_ids) {
    std::lock_guard<std::mutex> lock(mutex_);
    if (doc_ids.empty()) {
        return current_snapshot_->version;
    }

    auto next_snapshot = std::make_shared<IndexSnapshot>();
    next_snapshot->version = current_snapshot_->version + 1;
    next_snapshot->segments = current_snapshot_->segments;

    bool changed = false;
    for (auto& seg : next_snapshot->segments) {
        for (uint64_t doc_id : doc_ids) {
            if (seg.index->get_document(doc_id) != nullptr && seg.tombstones.insert(doc_id).second) {
                changed = true;
            }
        }
    }

    if (!changed) {
        return current_snapshot_->version;
    }

    write_manifest_atomic(*next_snapshot);
    current_snapshot_ = next_snapshot;
    return next_snapshot->version;
}

uint64_t SegmentManager::merge_segments(const std::vector<uint64_t>& segment_ids) {
    std::lock_guard<std::mutex> lock(mutex_);
    std::unordered_set<uint64_t> target_ids(segment_ids.begin(), segment_ids.end());
    if (target_ids.size() < 2) {
        return current_snapshot_->version;
    }

    std::vector<MergeSegmentSource> sources;
    std::vector<LoadedSegment> remaining_segments;
    std::vector<std::string> old_filenames;

    for (const auto& seg : current_snapshot_->segments) {
        if (target_ids.count(seg.segment_id) > 0) {
            sources.push_back(MergeSegmentSource{
                .index = seg.index.get(),
                .tombstones = &seg.tombstones
            });
            old_filenames.push_back(seg.filename);
        } else {
            remaining_segments.push_back(seg);
        }
    }

    if (sources.size() < 2) {
        return current_snapshot_->version;
    }

    auto merged_index = std::make_shared<InvertedIndex>(InvertedIndex::merge(sources));
    const uint64_t new_seg_id = next_segment_id_++;
    const std::string filename = make_segment_filename(new_seg_id);
    const auto final_path = index_dir_ / filename;
    const auto tmp_path = index_dir_ / (filename + ".tmp");

    merged_index->save_to_file(tmp_path.string());
    (void)InvertedIndex::load_from_file(tmp_path.string());
    std::filesystem::rename(tmp_path, final_path);

    auto next_snapshot = std::make_shared<IndexSnapshot>();
    next_snapshot->version = current_snapshot_->version + 1;
    next_snapshot->segments = std::move(remaining_segments);
    next_snapshot->segments.push_back(LoadedSegment{
        .segment_id = new_seg_id,
        .filename = filename,
        .index = std::move(merged_index),
        .tombstones = {}
    });

    write_manifest_atomic(*next_snapshot);
    current_snapshot_ = next_snapshot;

    for (auto& old_file : old_filenames) {
        retired_files_.push_back(std::move(old_file));
    }
    retire_unused_segments_locked();
    return next_snapshot->version;
}

uint64_t SegmentManager::compact_all() {
    std::vector<uint64_t> all_ids;
    {
        std::lock_guard<std::mutex> lock(mutex_);
        all_ids.reserve(current_snapshot_->segments.size());
        for (const auto& seg : current_snapshot_->segments) {
            all_ids.push_back(seg.segment_id);
        }
    }
    return merge_segments(all_ids);
}

void SegmentManager::prune_expired_readers_locked() const {
    active_readers_.erase(
        std::remove_if(
            active_readers_.begin(),
            active_readers_.end(),
            [](const std::weak_ptr<const IndexSnapshot>& wp) { return wp.expired(); }
        ),
        active_readers_.end()
    );
}

bool SegmentManager::is_file_in_use_locked(std::string_view filename) const {
    if (current_snapshot_ && current_snapshot_->contains_segment_file(filename)) {
        return true;
    }
    for (const auto& wp : active_readers_) {
        if (auto sp = wp.lock()) {
            if (sp->contains_segment_file(filename)) {
                return true;
            }
        }
    }
    return false;
}

std::size_t SegmentManager::retire_unused_segments_locked() {
    prune_expired_readers_locked();
    std::size_t removed = 0;
    std::vector<std::string> still_needed;

    for (const auto& filename : retired_files_) {
        if (is_file_in_use_locked(filename)) {
            still_needed.push_back(filename);
        } else {
            std::error_code ec;
            std::filesystem::remove(index_dir_ / filename, ec);
            ++removed;
        }
    }

    retired_files_ = std::move(still_needed);
    return removed;
}

std::size_t SegmentManager::retire_unused_segments() {
    std::lock_guard<std::mutex> lock(mutex_);
    return retire_unused_segments_locked();
}

std::shared_ptr<const IndexSnapshot> SegmentManager::acquire_snapshot() const {
    std::lock_guard<std::mutex> lock(mutex_);
    prune_expired_readers_locked();
    active_readers_.push_back(current_snapshot_);
    return current_snapshot_;
}

SegmentStats SegmentManager::stats() const {
    std::lock_guard<std::mutex> lock(mutex_);
    uint64_t tombstones = 0;
    for (const auto& seg : current_snapshot_->segments) {
        tombstones += seg.tombstones.size();
    }
    return SegmentStats{
        .version = current_snapshot_->version,
        .segment_count = current_snapshot_->segments.size(),
        .live_documents = current_snapshot_->live_document_count(),
        .tombstone_count = tombstones,
        .retired_pending_count = retired_files_.size()
    };
}

SearchResponse SegmentManager::search(
    std::string_view query,
    const QueryOptions& options
) const {
    SearchResponse response;
    response.offset = options.offset;
    response.limit = options.limit;

    auto ast = QueryParser::parse(query);
    if (!ast || ast->type == QueryNodeType::EMPTY) {
        return response;
    }

    auto snapshot = acquire_snapshot();

    std::vector<std::string> raw_positive_terms;
    collect_positive_query_terms(*ast, raw_positive_terms);

    Tokenizer tokenizer(remove_stop_words_);
    std::vector<std::string> query_terms;
    std::unordered_set<std::string> seen_terms;
    for (const auto& raw : raw_positive_terms) {
        for (const auto& tok : tokenizer.tokenize_indexed(raw)) {
            if (seen_terms.insert(tok.term).second) {
                query_terms.push_back(tok.term);
            }
        }
    }

    uint64_t global_docs = 0;
    uint64_t global_body_tokens = 0;
    uint64_t global_title_tokens = 0;
    uint64_t global_headings_tokens = 0;

    std::unordered_map<std::string, uint64_t> global_body_df;
    std::unordered_map<std::string, uint64_t> global_title_df;
    std::unordered_map<std::string, uint64_t> global_headings_df;

    for (const auto& seg : snapshot->segments) {
        for (uint64_t doc_id : seg.index->all_document_ids()) {
            if (seg.tombstones.count(doc_id) > 0) {
                continue;
            }
            const auto* meta = seg.index->get_document(doc_id);
            if (!meta) {
                continue;
            }
            ++global_docs;
            global_body_tokens += meta->doc_length;
            global_title_tokens += meta->title_length;
            global_headings_tokens += meta->headings_length;
        }

        for (const auto& term : query_terms) {
            global_body_df[term] += count_live_postings(seg.index->get_postings(term), seg.tombstones);
            global_title_df[term] += count_live_postings(seg.index->get_title_postings(term), seg.tombstones);
            global_headings_df[term] += count_live_postings(seg.index->get_headings_postings(term), seg.tombstones);
        }
    }

    const double avg_body_dl = global_docs > 0
        ? static_cast<double>(global_body_tokens) / static_cast<double>(global_docs)
        : 0.0;
    const double avg_title_dl = global_docs > 0
        ? static_cast<double>(global_title_tokens) / static_cast<double>(global_docs)
        : 0.0;
    const double avg_headings_dl = global_docs > 0
        ? static_cast<double>(global_headings_tokens) / static_cast<double>(global_docs)
        : 0.0;

    struct CandidateRef {
        const LoadedSegment* segment;
        const DocumentMetadata* meta;
        double score;
        ScoreExplanation explanation;
    };

    std::vector<CandidateRef> candidates;

    for (const auto& seg : snapshot->segments) {
        QueryOptions seg_opts;
        seg_opts.offset = 0;
        seg_opts.limit = 0;
        seg_opts.domain_filter = options.domain_filter;
        seg_opts.include_subdomains = options.include_subdomains;
        seg_opts.min_fetched_at = options.min_fetched_at;
        seg_opts.max_fetched_at = options.max_fetched_at;
        seg_opts.ranking_mode = RankingMode::DOC_ID;

        QueryEngine seg_engine(*seg.index);
        auto seg_res = seg_engine.search(query, seg_opts);

        for (uint64_t doc_id : seg_res.matching_doc_ids) {
            if (seg.tombstones.count(doc_id) > 0) {
                continue;
            }
            const auto* meta = seg.index->get_document(doc_id);
            if (!meta) {
                continue;
            }

            ScoreExplanation expl;
            if (options.ranking_mode != RankingMode::DOC_ID) {
                for (const auto& term : query_terms) {
                    const uint32_t body_tf = find_tf(seg.index->get_postings(term), doc_id);
                    const uint64_t body_df = global_body_df[term];

                    if (options.ranking_mode == RankingMode::TF_IDF) {
                        if (body_tf > 0 && meta->doc_length > 0) {
                            const double tf = static_cast<double>(body_tf) / static_cast<double>(meta->doc_length);
                            const double idf = Ranker::tfidf_idf(global_docs, body_df);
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
                        const double idf = Ranker::bm25_idf(global_docs, body_df);
                        const double raw = Ranker::bm25_term_score(
                            body_tf,
                            idf,
                            meta->doc_length,
                            avg_body_dl,
                            options.ranking_config.k1,
                            options.ranking_config.b
                        );
                        const double weighted = (options.ranking_mode == RankingMode::BM25_COMBINED)
                            ? raw * options.ranking_config.body_weight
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

                    if (options.ranking_mode == RankingMode::BM25_COMBINED) {
                        const uint32_t title_tf = find_tf(seg.index->get_title_postings(term), doc_id);
                        if (title_tf > 0) {
                            const uint64_t title_df = global_title_df[term];
                            const double idf = Ranker::bm25_idf(global_docs, title_df);
                            const double weighted = Ranker::bm25_term_score(
                                title_tf,
                                idf,
                                meta->title_length,
                                avg_title_dl,
                                options.ranking_config.k1,
                                options.ranking_config.b
                            ) * options.ranking_config.title_weight;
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

                        const uint32_t headings_tf = find_tf(seg.index->get_headings_postings(term), doc_id);
                        if (headings_tf > 0) {
                            const uint64_t headings_df = global_headings_df[term];
                            const double idf = Ranker::bm25_idf(global_docs, headings_df);
                            const double weighted = Ranker::bm25_term_score(
                                headings_tf,
                                idf,
                                meta->headings_length,
                                avg_headings_dl,
                                options.ranking_config.k1,
                                options.ranking_config.b
                            ) * options.ranking_config.headings_weight;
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

                if (options.ranking_mode == RankingMode::BM25_COMBINED && options.pagerank_scores != nullptr) {
                    auto pr_it = options.pagerank_scores->find(doc_id);
                    if (pr_it != options.pagerank_scores->end()) {
                        expl.pagerank_score = pr_it->second * options.ranking_config.pagerank_weight;
                    }
                }

                expl.total_score =
                    expl.body_score + expl.title_score + expl.headings_score + expl.pagerank_score;
            }

            candidates.push_back(CandidateRef{
                .segment = &seg,
                .meta = meta,
                .score = expl.total_score,
                .explanation = std::move(expl)
            });
        }
    }

    if (options.ranking_mode == RankingMode::DOC_ID) {
        std::sort(
            candidates.begin(),
            candidates.end(),
            [](const CandidateRef& a, const CandidateRef& b) {
                return a.meta->doc_id < b.meta->doc_id;
            }
        );
    } else {
        std::sort(
            candidates.begin(),
            candidates.end(),
            [](const CandidateRef& a, const CandidateRef& b) {
                if (a.score != b.score) {
                    return a.score > b.score;
                }
                return a.meta->doc_id < b.meta->doc_id;
            }
        );
    }

    response.total_hits = candidates.size();
    response.matching_doc_ids.reserve(candidates.size());
    for (const auto& c : candidates) {
        response.matching_doc_ids.push_back(c.meta->doc_id);
    }
    std::sort(response.matching_doc_ids.begin(), response.matching_doc_ids.end());

    if (options.offset < candidates.size() && options.limit > 0) {
        std::size_t end = std::min(candidates.size(), options.offset + options.limit);
        response.hits.reserve(end - options.offset);
        for (std::size_t i = options.offset; i < end; ++i) {
            const auto& c = candidates[i];
            response.hits.push_back(SearchHit{
                .doc_id = c.meta->doc_id,
                .url = c.meta->url,
                .title = c.meta->title,
                .fetched_at = c.meta->fetched_at,
                .score = c.score,
                .explanation = options.include_explanation
                    ? std::optional<ScoreExplanation>(c.explanation)
                    : std::nullopt
            });
        }
    }

    return response;
}

}
