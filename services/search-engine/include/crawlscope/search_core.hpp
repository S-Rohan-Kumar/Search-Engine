#pragma once

#include <string>
#include <string_view>
#include <vector>

namespace crawlscope {

struct EngineInfo {
    std::string name;
    std::string version;
    std::string standard;
};

class SearchCore {
public:
    SearchCore();
    ~SearchCore() = default;

    EngineInfo get_info() const;
    std::vector<std::string> tokenize(std::string_view text) const;
};

}
