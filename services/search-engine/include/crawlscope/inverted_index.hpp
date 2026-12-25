#pragma once

#include "crawlscope/tokenizer.hpp"
#include <cstdint>
#include <string>
#include <string_view>
#include <unordered_map>
#include <unordered_set>
#include <vector>

namespace crawlscope {

struct Posting {
    uint64_t doc_id;
    uint32_t term_frequency;
    std::vector<uint32_t> positions;
};

struct DocumentInput {
    uint64_t doc_id;
    std::string url;
    std::string title;
    std::string content;
    uint64_t fetched_at = 0;
    std::string headings = "";
};

struct DocumentMetadata {
    uint64_t doc_id;
    std::string url;
    std::string title;
    uint32_t doc_length;
    uint64_t fetched_at = 0;
    uint32_t title_length = 0;
    uint32_t headings_length = 0;
};

struct MergeSegmentSource {
    const class InvertedIndex* index = nullptr;
    const std::unordered_set<uint64_t>* tombstones = nullptr;
};

class InvertedIndex {
public:
    explicit InvertedIndex(bool remove_stop_words = true);

    void index_document(const DocumentInput& doc);
    bool remove_document(uint64_t doc_id);

    const std::vector<Posting>& get_postings(std::string_view term) const;
    const std::vector<Posting>& get_title_postings(std::string_view term) const;
    const std::vector<Posting>& get_headings_postings(std::string_view term) const;

    const DocumentMetadata* get_document(uint64_t doc_id) const;
    std::vector<uint64_t> all_document_ids() const;
    const Tokenizer& tokenizer() const;

    uint64_t total_documents() const;
    uint64_t document_frequency(std::string_view term) const;
    uint64_t title_document_frequency(std::string_view term) const;
    uint64_t headings_document_frequency(std::string_view term) const;

    uint32_t document_length(uint64_t doc_id) const;
    uint32_t title_length(uint64_t doc_id) const;
    uint32_t headings_length(uint64_t doc_id) const;

    double average_document_length() const;
    double average_title_length() const;
    double average_headings_length() const;

    std::size_t vocabulary_size() const;
    bool remove_stop_words() const;

    std::vector<uint8_t> serialize() const;
    static InvertedIndex deserialize(const std::vector<uint8_t>& buffer);

    void save_to_file(const std::string& path) const;
    static InvertedIndex load_from_file(const std::string& path);

    static InvertedIndex merge(const std::vector<MergeSegmentSource>& sources);

private:
    Tokenizer tokenizer_;
    std::unordered_map<std::string, std::vector<Posting>> index_;
    std::unordered_map<std::string, std::vector<Posting>> title_index_;
    std::unordered_map<std::string, std::vector<Posting>> headings_index_;
    std::unordered_map<uint64_t, DocumentMetadata> documents_;
    std::unordered_map<uint64_t, std::vector<std::string>> doc_terms_;
    std::unordered_map<uint64_t, std::vector<std::string>> doc_title_terms_;
    std::unordered_map<uint64_t, std::vector<std::string>> doc_headings_terms_;
    uint64_t total_tokens_ = 0;
    uint64_t total_title_tokens_ = 0;
    uint64_t total_headings_tokens_ = 0;

    static void insert_posting(
        std::unordered_map<std::string, std::vector<Posting>>& target_index,
        const std::string& term,
        Posting posting
    );
    static void remove_doc_from_field(
        std::unordered_map<std::string, std::vector<Posting>>& target_index,
        std::unordered_map<uint64_t, std::vector<std::string>>& doc_term_map,
        uint64_t doc_id
    );
    uint32_t index_field(
        uint64_t doc_id,
        std::string_view text,
        std::unordered_map<std::string, std::vector<Posting>>& target_index,
        std::unordered_map<uint64_t, std::vector<std::string>>& doc_term_map
    );
};

}
