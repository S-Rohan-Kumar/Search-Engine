#include <gtest/gtest.h>
#include "crawlscope/search_core.hpp"

TEST(SearchCoreTest, ReturnsEngineInfo) {
    crawlscope::SearchCore core;
    auto info = core.get_info();
    EXPECT_EQ(info.version, "0.1.0");
    EXPECT_EQ(info.standard, "C++20");
}

TEST(SearchCoreTest, TokenizesAndNormalizesToLowercase) {
    crawlscope::SearchCore core;
    auto tokens = core.tokenize("Hello, World! Indexing 123.");

    std::vector<std::string> expected = {"hello", "world", "indexing", "123"};
    EXPECT_EQ(tokens, expected);
}

TEST(SearchCoreTest, HandlesEmptyStringsAndPunctuationOnly) {
    crawlscope::SearchCore core;
    EXPECT_TRUE(core.tokenize("").empty());
    EXPECT_TRUE(core.tokenize("   !!! ??? ,,, ").empty());
}
