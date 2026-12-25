#pragma once

#include <cstdint>
#include <cstddef>
#include <vector>

namespace crawlscope {

void write_varint(std::vector<uint8_t>& out, uint64_t value);
uint64_t read_varint(const std::vector<uint8_t>& data, std::size_t& offset);
uint32_t crc32_compute(const uint8_t* data, std::size_t length);

}
