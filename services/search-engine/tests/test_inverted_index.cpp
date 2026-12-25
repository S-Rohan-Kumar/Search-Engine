#include <gtest/gtest.h>
#include "crawlscope/inverted_index.hpp"
#include "crawlscope/tokenizer.hpp"
#include "crawlscope/varint.hpp"
#include <filesystem>
#include <limits>
#include <stdexcept>

TEST(VarintTest, RoundTripsBoundaryValues) {
    std::vector<uint64_t> values = {
        0ULL,
        1ULL,
        127ULL,
        128ULL,
        16383ULL,
        16384ULL,
        1000000ULL,
        std::numeric_limits<uint64_t>::max()
    };

    std::vector<uint8_t> encoded;
    for (uint64_t val : values) {
        crawlscope::write_varint(encoded, val);
    }

    std::size_t offset = 0;
    for (uint64_t expected : values) {
        EXPECT_EQ(crawlscope::read_varint(encoded, offset), expected);
    }
    EXPECT_EQ(offset, encoded.size());
}

TEST(TokenizerTest, PreservesRawPositionsWhenSkippingStopWords) {
    crawlscope::Tokenizer tokenizer(true);
    auto tokens = tokenizer.tokenize_indexed("the event in the loop");

    ASSERT_EQ(tokens.size(), 2U);
    EXPECT_EQ(tokens[0].term, "event");
    EXPECT_EQ(tokens[0].position, 1U);
    EXPECT_EQ(tokens[1].term, "loop");
    EXPECT_EQ(tokens[1].position, 4U);
}

TEST(InvertedIndexTest, BuildsPostingListsAndMaintainsStatistics) {
    crawlscope::InvertedIndex idx(true);
    idx.index_document({1, "https://a.test/1", "Doc 1", "JavaScript event loop"});
    idx.index_document({2, "https://a.test/2", "Doc 2", "JavaScript promises"});
    idx.index_document({3, "https://a.test/3", "Doc 3", "Python event loop"});

    EXPECT_EQ(idx.total_documents(), 3U);
    EXPECT_EQ(idx.document_frequency("javascript"), 2U);
    EXPECT_EQ(idx.document_frequency("event"), 2U);
    EXPECT_EQ(idx.document_frequency("python"), 1U);
    EXPECT_EQ(idx.document_frequency("missing"), 0U);
    EXPECT_EQ(idx.document_length(1), 3U);
    EXPECT_EQ(idx.document_length(2), 2U);
    EXPECT_DOUBLE_EQ(idx.average_document_length(), 8.0 / 3.0);

    const auto& js_postings = idx.get_postings("JavaScript");
    ASSERT_EQ(js_postings.size(), 2U);
    EXPECT_EQ(js_postings[0].doc_id, 1U);
    EXPECT_EQ(js_postings[1].doc_id, 2U);
}

TEST(InvertedIndexTest, TracksRepeatedTermsAndSortedOutOfOrderDocIds) {
    crawlscope::InvertedIndex idx(false);
    idx.index_document({30, "https://a.test/30", "D30", "index search index build index"});
    idx.index_document({10, "https://a.test/10", "D10", "search core"});

    const auto& search_postings = idx.get_postings("search");
    ASSERT_EQ(search_postings.size(), 2U);
    EXPECT_EQ(search_postings[0].doc_id, 10U);
    EXPECT_EQ(search_postings[1].doc_id, 30U);

    const auto& index_postings = idx.get_postings("index");
    ASSERT_EQ(index_postings.size(), 1U);
    EXPECT_EQ(index_postings[0].doc_id, 30U);
    EXPECT_EQ(index_postings[0].term_frequency, 3U);
    EXPECT_EQ(index_postings[0].positions, (std::vector<uint32_t>{0, 2, 4}));
}

TEST(InvertedIndexTest, HandlesEmptyDocumentsAndDuplicateDocIdReplacement) {
    crawlscope::InvertedIndex idx(true);
    idx.index_document({1, "https://a.test/1", "Empty", ""});
    EXPECT_EQ(idx.total_documents(), 1U);
    EXPECT_EQ(idx.document_length(1), 0U);

    idx.index_document({1, "https://a.test/1", "First", "alpha beta"});
    EXPECT_EQ(idx.total_documents(), 1U);
    EXPECT_EQ(idx.document_frequency("alpha"), 1U);
    EXPECT_EQ(idx.document_length(1), 2U);

    idx.index_document({1, "https://a.test/1", "Replaced", "gamma"});
    EXPECT_EQ(idx.total_documents(), 1U);
    EXPECT_EQ(idx.document_frequency("alpha"), 0U);
    EXPECT_EQ(idx.document_frequency("beta"), 0U);
    EXPECT_EQ(idx.document_frequency("gamma"), 1U);
    EXPECT_EQ(idx.document_length(1), 1U);
    EXPECT_EQ(idx.get_document(1)->title, "Replaced");

    EXPECT_TRUE(idx.remove_document(1));
    EXPECT_FALSE(idx.remove_document(1));
    EXPECT_EQ(idx.total_documents(), 0U);
    EXPECT_EQ(idx.vocabulary_size(), 0U);
}

TEST(InvertedIndexTest, SerializesAndReloadsFromDiskWithDeltaVarintEncoding) {
    crawlscope::InvertedIndex original(true);
    original.index_document({100, "https://react.dev/learn", "Learn", "React hooks state effect hooks"});
    original.index_document({250, "https://nodejs.org/docs", "Node", "Node event loop streams"});
    original.index_document({500, "https://a.test/empty", "Empty", ""});

    auto temp_path = (std::filesystem::temp_directory_path() / "crawlscope_test_index.csidx").string();
    original.save_to_file(temp_path);

    auto reloaded = crawlscope::InvertedIndex::load_from_file(temp_path);
    std::filesystem::remove(temp_path);

    EXPECT_EQ(reloaded.total_documents(), 3U);
    EXPECT_EQ(reloaded.vocabulary_size(), original.vocabulary_size());
    EXPECT_DOUBLE_EQ(reloaded.average_document_length(), original.average_document_length());
    EXPECT_EQ(reloaded.get_document(250)->title, "Node");
    EXPECT_EQ(reloaded.document_length(500), 0U);

    const auto& hooks = reloaded.get_postings("hooks");
    ASSERT_EQ(hooks.size(), 1U);
    EXPECT_EQ(hooks[0].doc_id, 100U);
    EXPECT_EQ(hooks[0].term_frequency, 2U);
    EXPECT_EQ(hooks[0].positions, (std::vector<uint32_t>{1, 4}));
}

TEST(InvertedIndexTest, RejectsCorruptedTruncatedAndIncompatibleIndexFiles) {
    crawlscope::InvertedIndex idx(true);
    idx.index_document({1, "https://a.test/1", "Doc", "inverted index compression"});
    auto bytes = idx.serialize();

    auto bad_magic = bytes;
    bad_magic[0] = 'X';
    EXPECT_THROW(crawlscope::InvertedIndex::deserialize(bad_magic), std::runtime_error);

    auto flipped_payload = bytes;
    flipped_payload[bytes.size() / 2] ^= 0xFFU;
    EXPECT_THROW(crawlscope::InvertedIndex::deserialize(flipped_payload), std::runtime_error);

    auto truncated = std::vector<uint8_t>(bytes.begin(), bytes.begin() + 10);
    EXPECT_THROW(crawlscope::InvertedIndex::deserialize(truncated), std::runtime_error);
}
