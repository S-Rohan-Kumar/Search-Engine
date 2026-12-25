#include "crawlscope/inverted_index.hpp"
#include "crawlscope/varint.hpp"
#include <algorithm>
#include <array>
#include <cstring>
#include <fstream>
#include <stdexcept>
#include <utility>

namespace crawlscope {

namespace {

constexpr std::array<uint8_t, 4> MAGIC_BYTES = {'C', 'S', 'I', 'X'};
constexpr uint32_t FORMAT_VERSION = 3;

void write_u32_le(std::vector<uint8_t>& out, uint32_t val) {
    out.push_back(static_cast<uint8_t>(val & 0xFFU));
    out.push_back(static_cast<uint8_t>((val >> 8U) & 0xFFU));
    out.push_back(static_cast<uint8_t>((val >> 16U) & 0xFFU));
    out.push_back(static_cast<uint8_t>((val >> 24U) & 0xFFU));
}

void write_u64_le(std::vector<uint8_t>& out, uint64_t val) {
    for (int i = 0; i < 8; ++i) {
        out.push_back(static_cast<uint8_t>((val >> (i * 8)) & 0xFFU));
    }
}

uint32_t read_u32_le(const std::vector<uint8_t>& data, std::size_t& offset) {
    if (offset + 4 > data.size()) {
        throw std::runtime_error("Unexpected end of buffer while reading uint32");
    }
    uint32_t val = static_cast<uint32_t>(data[offset])
        | (static_cast<uint32_t>(data[offset + 1]) << 8U)
        | (static_cast<uint32_t>(data[offset + 2]) << 16U)
        | (static_cast<uint32_t>(data[offset + 3]) << 24U);
    offset += 4;
    return val;
}

uint64_t read_u64_le(const std::vector<uint8_t>& data, std::size_t& offset) {
    if (offset + 8 > data.size()) {
        throw std::runtime_error("Unexpected end of buffer while reading uint64");
    }
    uint64_t val = 0;
    for (int i = 0; i < 8; ++i) {
        val |= static_cast<uint64_t>(data[offset + i]) << (i * 8);
    }
    offset += 8;
    return val;
}

void write_string(std::vector<uint8_t>& out, const std::string& str) {
    write_varint(out, str.size());
    out.insert(out.end(), str.begin(), str.end());
}

std::string read_string(const std::vector<uint8_t>& data, std::size_t& offset) {
    uint64_t len = read_varint(data, offset);
    if (offset + len > data.size()) {
        throw std::runtime_error("Corrupted string length in index file");
    }
    std::string str(reinterpret_cast<const char*>(data.data() + offset), static_cast<std::size_t>(len));
    offset += static_cast<std::size_t>(len);
    return str;
}

void serialize_posting_map(
    std::vector<uint8_t>& out,
    const std::unordered_map<std::string, std::vector<Posting>>& map
) {
    std::vector<std::string> sorted_terms;
    sorted_terms.reserve(map.size());
    for (const auto& [term, postings] : map) {
        sorted_terms.push_back(term);
    }
    std::sort(sorted_terms.begin(), sorted_terms.end());

    write_varint(out, sorted_terms.size());

    for (const auto& term : sorted_terms) {
        const auto& postings = map.at(term);
        write_string(out, term);
        write_varint(out, postings.size());

        uint64_t prev_doc_id = 0;
        for (const auto& p : postings) {
            uint64_t doc_delta = p.doc_id - prev_doc_id;
            prev_doc_id = p.doc_id;
            write_varint(out, doc_delta);
            write_varint(out, p.term_frequency);
            write_varint(out, p.positions.size());

            uint32_t prev_pos = 0;
            for (uint32_t pos : p.positions) {
                uint32_t pos_delta = pos - prev_pos;
                prev_pos = pos;
                write_varint(out, pos_delta);
            }
        }
    }
}

void deserialize_posting_map(
    const std::vector<uint8_t>& data,
    std::size_t& offset,
    std::size_t payload_size,
    std::unordered_map<std::string, std::vector<Posting>>& target_map,
    std::unordered_map<uint64_t, std::vector<std::string>>& doc_term_map
) {
    uint64_t term_count = read_varint(data, offset);

    for (uint64_t t = 0; t < term_count; ++t) {
        std::string term = read_string(data, offset);
        uint64_t posting_count = read_varint(data, offset);

        std::vector<Posting> postings;
        postings.reserve(static_cast<std::size_t>(posting_count));

        uint64_t running_doc_id = 0;
        for (uint64_t p_idx = 0; p_idx < posting_count; ++p_idx) {
            uint64_t doc_delta = read_varint(data, offset);
            running_doc_id += doc_delta;

            uint32_t tf = static_cast<uint32_t>(read_varint(data, offset));
            uint64_t pos_count = read_varint(data, offset);

            std::vector<uint32_t> positions;
            positions.reserve(static_cast<std::size_t>(pos_count));

            uint32_t running_pos = 0;
            for (uint64_t k = 0; k < pos_count; ++k) {
                uint32_t pos_delta = static_cast<uint32_t>(read_varint(data, offset));
                running_pos += pos_delta;
                positions.push_back(running_pos);
            }

            doc_term_map[running_doc_id].push_back(term);
            postings.push_back(Posting{
                .doc_id = running_doc_id,
                .term_frequency = tf,
                .positions = std::move(positions)
            });
        }

        if (offset > payload_size) {
            throw std::runtime_error("Index posting table exceeds payload bounds");
        }

        target_map[std::move(term)] = std::move(postings);
    }
}

}

InvertedIndex::InvertedIndex(bool remove_stop_words) : tokenizer_(remove_stop_words) {}

bool InvertedIndex::remove_stop_words() const {
    return tokenizer_.is_stop_word("the");
}

const Tokenizer& InvertedIndex::tokenizer() const {
    return tokenizer_;
}

void InvertedIndex::insert_posting(
    std::unordered_map<std::string, std::vector<Posting>>& target_index,
    const std::string& term,
    Posting posting
) {
    auto& list = target_index[term];
    auto it = std::lower_bound(
        list.begin(),
        list.end(),
        posting.doc_id,
        [](const Posting& existing, uint64_t target_id) {
            return existing.doc_id < target_id;
        }
    );
    list.insert(it, std::move(posting));
}

void InvertedIndex::remove_doc_from_field(
    std::unordered_map<std::string, std::vector<Posting>>& target_index,
    std::unordered_map<uint64_t, std::vector<std::string>>& doc_term_map,
    uint64_t doc_id
) {
    auto terms_it = doc_term_map.find(doc_id);
    if (terms_it == doc_term_map.end()) {
        return;
    }
    for (const auto& term : terms_it->second) {
        auto idx_it = target_index.find(term);
        if (idx_it == target_index.end()) {
            continue;
        }
        auto& postings = idx_it->second;
        auto pos_it = std::lower_bound(
            postings.begin(),
            postings.end(),
            doc_id,
            [](const Posting& p, uint64_t target) { return p.doc_id < target; }
        );
        if (pos_it != postings.end() && pos_it->doc_id == doc_id) {
            postings.erase(pos_it);
        }
        if (postings.empty()) {
            target_index.erase(idx_it);
        }
    }
    doc_term_map.erase(terms_it);
}

bool InvertedIndex::remove_document(uint64_t doc_id) {
    auto doc_it = documents_.find(doc_id);
    if (doc_it == documents_.end()) {
        return false;
    }

    total_tokens_ -= doc_it->second.doc_length;
    total_title_tokens_ -= doc_it->second.title_length;
    total_headings_tokens_ -= doc_it->second.headings_length;
    documents_.erase(doc_it);

    remove_doc_from_field(index_, doc_terms_, doc_id);
    remove_doc_from_field(title_index_, doc_title_terms_, doc_id);
    remove_doc_from_field(headings_index_, doc_headings_terms_, doc_id);

    return true;
}

uint32_t InvertedIndex::index_field(
    uint64_t doc_id,
    std::string_view text,
    std::unordered_map<std::string, std::vector<Posting>>& target_index,
    std::unordered_map<uint64_t, std::vector<std::string>>& doc_term_map
) {
    auto tokens = tokenizer_.tokenize_indexed(text);
    uint32_t field_len = static_cast<uint32_t>(tokens.size());

    std::unordered_map<std::string, std::vector<uint32_t>> term_positions;
    for (const auto& tok : tokens) {
        term_positions[tok.term].push_back(tok.position);
    }

    std::vector<std::string> unique_terms;
    unique_terms.reserve(term_positions.size());

    for (auto& [term, positions] : term_positions) {
        unique_terms.push_back(term);
        uint32_t freq = static_cast<uint32_t>(positions.size());
        insert_posting(
            target_index,
            term,
            Posting{
                .doc_id = doc_id,
                .term_frequency = freq,
                .positions = std::move(positions)
            }
        );
    }

    if (!unique_terms.empty()) {
        doc_term_map[doc_id] = std::move(unique_terms);
    }
    return field_len;
}

void InvertedIndex::index_document(const DocumentInput& doc) {
    remove_document(doc.doc_id);

    uint32_t body_len = index_field(doc.doc_id, doc.content, index_, doc_terms_);
    uint32_t title_len = index_field(doc.doc_id, doc.title, title_index_, doc_title_terms_);
    uint32_t headings_len = index_field(doc.doc_id, doc.headings, headings_index_, doc_headings_terms_);

    documents_[doc.doc_id] = DocumentMetadata{
        .doc_id = doc.doc_id,
        .url = doc.url,
        .title = doc.title,
        .doc_length = body_len,
        .fetched_at = doc.fetched_at,
        .title_length = title_len,
        .headings_length = headings_len
    };
    total_tokens_ += body_len;
    total_title_tokens_ += title_len;
    total_headings_tokens_ += headings_len;
}

const std::vector<Posting>& InvertedIndex::get_postings(std::string_view term) const {
    static const std::vector<Posting> empty;
    auto normalized = tokenizer_.tokenize(term);
    if (normalized.empty()) {
        return empty;
    }
    auto it = index_.find(normalized.front());
    if (it == index_.end()) {
        return empty;
    }
    return it->second;
}

const std::vector<Posting>& InvertedIndex::get_title_postings(std::string_view term) const {
    static const std::vector<Posting> empty;
    auto normalized = tokenizer_.tokenize(term);
    if (normalized.empty()) {
        return empty;
    }
    auto it = title_index_.find(normalized.front());
    if (it == title_index_.end()) {
        return empty;
    }
    return it->second;
}

const std::vector<Posting>& InvertedIndex::get_headings_postings(std::string_view term) const {
    static const std::vector<Posting> empty;
    auto normalized = tokenizer_.tokenize(term);
    if (normalized.empty()) {
        return empty;
    }
    auto it = headings_index_.find(normalized.front());
    if (it == headings_index_.end()) {
        return empty;
    }
    return it->second;
}

const DocumentMetadata* InvertedIndex::get_document(uint64_t doc_id) const {
    auto it = documents_.find(doc_id);
    if (it == documents_.end()) {
        return nullptr;
    }
    return &it->second;
}

std::vector<uint64_t> InvertedIndex::all_document_ids() const {
    std::vector<uint64_t> ids;
    ids.reserve(documents_.size());
    for (const auto& [doc_id, meta] : documents_) {
        ids.push_back(doc_id);
    }
    std::sort(ids.begin(), ids.end());
    return ids;
}

uint64_t InvertedIndex::total_documents() const {
    return documents_.size();
}

uint64_t InvertedIndex::document_frequency(std::string_view term) const {
    return get_postings(term).size();
}

uint64_t InvertedIndex::title_document_frequency(std::string_view term) const {
    return get_title_postings(term).size();
}

uint64_t InvertedIndex::headings_document_frequency(std::string_view term) const {
    return get_headings_postings(term).size();
}

uint32_t InvertedIndex::document_length(uint64_t doc_id) const {
    auto it = documents_.find(doc_id);
    if (it == documents_.end()) {
        return 0;
    }
    return it->second.doc_length;
}

uint32_t InvertedIndex::title_length(uint64_t doc_id) const {
    auto it = documents_.find(doc_id);
    if (it == documents_.end()) {
        return 0;
    }
    return it->second.title_length;
}

uint32_t InvertedIndex::headings_length(uint64_t doc_id) const {
    auto it = documents_.find(doc_id);
    if (it == documents_.end()) {
        return 0;
    }
    return it->second.headings_length;
}

double InvertedIndex::average_document_length() const {
    if (documents_.empty()) {
        return 0.0;
    }
    return static_cast<double>(total_tokens_) / static_cast<double>(documents_.size());
}

double InvertedIndex::average_title_length() const {
    if (documents_.empty()) {
        return 0.0;
    }
    return static_cast<double>(total_title_tokens_) / static_cast<double>(documents_.size());
}

double InvertedIndex::average_headings_length() const {
    if (documents_.empty()) {
        return 0.0;
    }
    return static_cast<double>(total_headings_tokens_) / static_cast<double>(documents_.size());
}

std::size_t InvertedIndex::vocabulary_size() const {
    return index_.size();
}

std::vector<uint8_t> InvertedIndex::serialize() const {
    std::vector<uint8_t> out;
    out.insert(out.end(), MAGIC_BYTES.begin(), MAGIC_BYTES.end());
    write_u32_le(out, FORMAT_VERSION);
    write_u32_le(out, remove_stop_words() ? 1U : 0U);
    write_u64_le(out, documents_.size());
    write_u64_le(out, total_tokens_);
    write_u64_le(out, total_title_tokens_);
    write_u64_le(out, total_headings_tokens_);

    std::vector<const DocumentMetadata*> sorted_docs;
    sorted_docs.reserve(documents_.size());
    for (const auto& [id, meta] : documents_) {
        sorted_docs.push_back(&meta);
    }
    std::sort(
        sorted_docs.begin(),
        sorted_docs.end(),
        [](const DocumentMetadata* a, const DocumentMetadata* b) {
            return a->doc_id < b->doc_id;
        }
    );

    for (const auto* meta : sorted_docs) {
        write_u64_le(out, meta->doc_id);
        write_varint(out, meta->doc_length);
        write_varint(out, meta->title_length);
        write_varint(out, meta->headings_length);
        write_u64_le(out, meta->fetched_at);
        write_string(out, meta->url);
        write_string(out, meta->title);
    }

    serialize_posting_map(out, index_);
    serialize_posting_map(out, title_index_);
    serialize_posting_map(out, headings_index_);

    uint32_t checksum = crc32_compute(out.data(), out.size());
    write_u32_le(out, checksum);
    return out;
}

InvertedIndex InvertedIndex::deserialize(const std::vector<uint8_t>& buffer) {
    constexpr std::size_t MIN_SIZE = 4 + 4 + 4 + 8 + 8 + 8 + 8 + 4;
    if (buffer.size() < MIN_SIZE) {
        throw std::runtime_error("Index file too small or truncated");
    }

    std::size_t payload_size = buffer.size() - 4;
    std::size_t checksum_offset = payload_size;
    uint32_t stored_checksum = read_u32_le(buffer, checksum_offset);
    uint32_t computed_checksum = crc32_compute(buffer.data(), payload_size);
    if (stored_checksum != computed_checksum) {
        throw std::runtime_error("Index file checksum mismatch (corrupted data)");
    }

    std::size_t offset = 0;
    for (std::size_t i = 0; i < MAGIC_BYTES.size(); ++i) {
        if (buffer[offset++] != MAGIC_BYTES[i]) {
            throw std::runtime_error("Invalid index file magic header");
        }
    }

    uint32_t version = read_u32_le(buffer, offset);
    if (version != FORMAT_VERSION) {
        throw std::runtime_error("Unsupported index file version");
    }

    uint32_t flags = read_u32_le(buffer, offset);
    bool use_stop_words = (flags & 1U) != 0U;

    uint64_t doc_count = read_u64_le(buffer, offset);
    uint64_t expected_total_tokens = read_u64_le(buffer, offset);
    uint64_t expected_title_tokens = read_u64_le(buffer, offset);
    uint64_t expected_headings_tokens = read_u64_le(buffer, offset);

    InvertedIndex loaded(use_stop_words);
    uint64_t observed_tokens = 0;
    uint64_t observed_title_tokens = 0;
    uint64_t observed_headings_tokens = 0;

    for (uint64_t i = 0; i < doc_count; ++i) {
        uint64_t doc_id = read_u64_le(buffer, offset);
        uint32_t doc_length = static_cast<uint32_t>(read_varint(buffer, offset));
        uint32_t title_length = static_cast<uint32_t>(read_varint(buffer, offset));
        uint32_t headings_length = static_cast<uint32_t>(read_varint(buffer, offset));
        uint64_t fetched_at = read_u64_le(buffer, offset);
        std::string url = read_string(buffer, offset);
        std::string title = read_string(buffer, offset);

        if (offset > payload_size) {
            throw std::runtime_error("Index document table exceeds payload bounds");
        }

        loaded.documents_[doc_id] = DocumentMetadata{
            .doc_id = doc_id,
            .url = std::move(url),
            .title = std::move(title),
            .doc_length = doc_length,
            .fetched_at = fetched_at,
            .title_length = title_length,
            .headings_length = headings_length
        };
        observed_tokens += doc_length;
        observed_title_tokens += title_length;
        observed_headings_tokens += headings_length;
    }

    if (
        observed_tokens != expected_total_tokens ||
        observed_title_tokens != expected_title_tokens ||
        observed_headings_tokens != expected_headings_tokens
    ) {
        throw std::runtime_error("Index statistics mismatch: total token count invalid");
    }

    loaded.total_tokens_ = expected_total_tokens;
    loaded.total_title_tokens_ = expected_title_tokens;
    loaded.total_headings_tokens_ = expected_headings_tokens;

    deserialize_posting_map(buffer, offset, payload_size, loaded.index_, loaded.doc_terms_);
    deserialize_posting_map(buffer, offset, payload_size, loaded.title_index_, loaded.doc_title_terms_);
    deserialize_posting_map(buffer, offset, payload_size, loaded.headings_index_, loaded.doc_headings_terms_);

    if (offset != payload_size) {
        throw std::runtime_error("Index file has unexpected trailing bytes");
    }

    return loaded;
}

void InvertedIndex::save_to_file(const std::string& path) const {
    auto bytes = serialize();
    std::ofstream file(path, std::ios::binary | std::ios::trunc);
    if (!file.is_open()) {
        throw std::runtime_error("Failed to open index file for writing: " + path);
    }
    file.write(reinterpret_cast<const char*>(bytes.data()), static_cast<std::streamsize>(bytes.size()));
    if (!file.good()) {
        throw std::runtime_error("Failed writing index file: " + path);
    }
}

InvertedIndex InvertedIndex::load_from_file(const std::string& path) {
    std::ifstream file(path, std::ios::binary | std::ios::ate);
    if (!file.is_open()) {
        throw std::runtime_error("Failed to open index file for reading: " + path);
    }
    std::streamsize size = file.tellg();
    if (size < 0) {
        throw std::runtime_error("Failed to determine index file size: " + path);
    }
    file.seekg(0, std::ios::beg);
    std::vector<uint8_t> buffer(static_cast<std::size_t>(size));
    if (size > 0 && !file.read(reinterpret_cast<char*>(buffer.data()), size)) {
        throw std::runtime_error("Failed reading index file: " + path);
    }
    return deserialize(buffer);
}

namespace {

void merge_field_maps(
    const std::vector<const std::unordered_map<std::string, std::vector<Posting>>*>& maps,
    const std::vector<const std::unordered_set<uint64_t>*>& tombstones_per_source,
    std::unordered_map<std::string, std::vector<Posting>>& out_index,
    std::unordered_map<uint64_t, std::vector<std::string>>& out_doc_terms
) {
    std::unordered_set<std::string> all_terms;
    for (const auto* map_ptr : maps) {
        for (const auto& [term, postings] : *map_ptr) {
            all_terms.insert(term);
        }
    }

    std::vector<std::string> sorted_terms(all_terms.begin(), all_terms.end());
    std::sort(sorted_terms.begin(), sorted_terms.end());

    for (const auto& term : sorted_terms) {
        std::vector<Posting> merged;
        for (std::size_t s = 0; s < maps.size(); ++s) {
            auto it = maps[s]->find(term);
            if (it == maps[s]->end()) {
                continue;
            }
            const auto* tombstones = tombstones_per_source[s];
            for (const auto& posting : it->second) {
                if (tombstones && tombstones->count(posting.doc_id) > 0) {
                    continue;
                }
                merged.push_back(posting);
            }
        }

        if (merged.empty()) {
            continue;
        }

        std::sort(
            merged.begin(),
            merged.end(),
            [](const Posting& a, const Posting& b) {
                return a.doc_id < b.doc_id;
            }
        );

        std::vector<Posting> deduped;
        deduped.reserve(merged.size());
        for (auto& p : merged) {
            if (!deduped.empty() && deduped.back().doc_id == p.doc_id) {
                deduped.back() = std::move(p);
            } else {
                deduped.push_back(std::move(p));
            }
        }

        for (const auto& p : deduped) {
            out_doc_terms[p.doc_id].push_back(term);
        }
        out_index[term] = std::move(deduped);
    }
}

}

InvertedIndex InvertedIndex::merge(const std::vector<MergeSegmentSource>& sources) {
    bool use_stop_words = true;
    if (!sources.empty() && sources[0].index != nullptr) {
        use_stop_words = sources[0].index->remove_stop_words();
    }

    InvertedIndex merged(use_stop_words);
    std::vector<const std::unordered_map<std::string, std::vector<Posting>>*> body_maps;
    std::vector<const std::unordered_map<std::string, std::vector<Posting>>*> title_maps;
    std::vector<const std::unordered_map<std::string, std::vector<Posting>>*> headings_maps;
    std::vector<const std::unordered_set<uint64_t>*> tombstones_list;

    for (const auto& src : sources) {
        if (!src.index) {
            continue;
        }
        body_maps.push_back(&src.index->index_);
        title_maps.push_back(&src.index->title_index_);
        headings_maps.push_back(&src.index->headings_index_);
        tombstones_list.push_back(src.tombstones);

        for (const auto& [doc_id, meta] : src.index->documents_) {
            if (src.tombstones && src.tombstones->count(doc_id) > 0) {
                continue;
            }
            auto prev = merged.documents_.find(doc_id);
            if (prev != merged.documents_.end()) {
                merged.total_tokens_ -= prev->second.doc_length;
                merged.total_title_tokens_ -= prev->second.title_length;
                merged.total_headings_tokens_ -= prev->second.headings_length;
            }
            merged.documents_[doc_id] = meta;
            merged.total_tokens_ += meta.doc_length;
            merged.total_title_tokens_ += meta.title_length;
            merged.total_headings_tokens_ += meta.headings_length;
        }
    }

    merge_field_maps(body_maps, tombstones_list, merged.index_, merged.doc_terms_);
    merge_field_maps(title_maps, tombstones_list, merged.title_index_, merged.doc_title_terms_);
    merge_field_maps(headings_maps, tombstones_list, merged.headings_index_, merged.doc_headings_terms_);

    return merged;
}

}
