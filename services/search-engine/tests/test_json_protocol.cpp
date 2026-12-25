#include <gtest/gtest.h>
#include "crawlscope/json.hpp"

TEST(JsonProtocolTest, ParsesAndSerializesNestedObjectsAndEscapes) {
    const std::string raw = R"({"id":"req-1","op":"search","query":"\"event loop\"","limit":10,"explain":true})";
    auto parsed = crawlscope::JsonValue::parse(raw);

    EXPECT_TRUE(parsed.is_object());
    EXPECT_EQ(parsed.get("id")->as_string(), "req-1");
    EXPECT_EQ(parsed.get("op")->as_string(), "search");
    EXPECT_EQ(parsed.get("query")->as_string(), "\"event loop\"");
    EXPECT_EQ(parsed.get("limit")->as_uint64(), 10U);
    EXPECT_TRUE(parsed.get("explain")->as_bool());

    auto round_tripped = crawlscope::JsonValue::parse(parsed.dump());
    EXPECT_EQ(round_tripped.get("query")->as_string(), "\"event loop\"");
}
