#pragma once

#include <memory>
#include <string>
#include <string_view>
#include <vector>

namespace crawlscope {

enum class QueryNodeType {
    EMPTY,
    TERM,
    PHRASE,
    DOMAIN_FILTER,
    NOT,
    AND,
    OR
};

struct QueryNode {
    QueryNodeType type = QueryNodeType::EMPTY;
    std::string value;
    std::vector<std::string> phrase_terms;
    std::unique_ptr<QueryNode> left;
    std::unique_ptr<QueryNode> right;
};

class QueryParser {
public:
    static std::unique_ptr<QueryNode> parse(std::string_view input);
};

}
