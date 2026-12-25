#pragma once

#include "crawlscope/tokenizer.hpp"
#include <cstdint>
#include <string>
#include <string_view>
#include <unordered_map>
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
};

struct DocumentMetadata {
    uint64_t doc_id;
    std::string url;
    std::string title;
    uint32_t doc_length;
    uint64_t fetched_at = 0;
};

class InvertedIndex {
public:
    explicit InvertedIndex(bool remove_stop_words = true);

    void index_document(const DocumentInput& doc);
    bool remove_document(uint64_t doc_id);

    const std::vector<Posting>& get_postings(std::string_view term) const;
    const DocumentMetadata* get_document(uint64_t doc_id) const;
    std::vector<uint64_t> all_document_ids() const;
    const Tokenizer& tokenizer() const;

    uint64_t total_documents() const;
    uint64_t document_frequency(std::string_view term) const;
    uint32_t document_length(uint64_t doc_id) const;
    double average_document_length() const;
    std::size_t vocabulary_size() const;
    bool remove_stop_words() const;

    std::vector<uint8_t> serialize() const;
    static InvertedIndex deserialize(const std::vector<uint8_t>& buffer);

    void save_to_file(const std::string& path) const;
    static InvertedIndex load_from_file(const std::string& path);

private:
    Tokenizer tokenizer_;
    std::unordered_map<std::string, std::vector<Posting>> index_;
    std::unordered_map<uint64_t, DocumentMetadata> documents_;
    std::unordered_map<uint64_t, std::vector<std::string>> doc_terms_;
    uint64_t total_tokens_ = 0;

    void insert_posting(const std::string& term, Posting posting);
};

}
