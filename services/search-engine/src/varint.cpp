#include "crawlscope/varint.hpp"
#include <stdexcept>

namespace crawlscope {

void write_varint(std::vector<uint8_t>& out, uint64_t value) {
    while (value >= 0x80U) {
        out.push_back(static_cast<uint8_t>((value & 0x7FU) | 0x80U));
        value >>= 7U;
    }
    out.push_back(static_cast<uint8_t>(value));
}

uint64_t read_varint(const std::vector<uint8_t>& data, std::size_t& offset) {
    uint64_t result = 0;
    uint32_t shift = 0;

    while (offset < data.size()) {
        uint8_t byte = data[offset++];
        result |= static_cast<uint64_t>(byte & 0x7FU) << shift;
        if ((byte & 0x80U) == 0) {
            return result;
        }
        shift += 7U;
        if (shift >= 64U) {
            throw std::runtime_error("Corrupted varint: exceeds 64 bits");
        }
    }

    throw std::runtime_error("Unexpected end of buffer while reading varint");
}

uint32_t crc32_compute(const uint8_t* data, std::size_t length) {
    uint32_t crc = 0xFFFFFFFFU;
    for (std::size_t i = 0; i < length; ++i) {
        crc ^= static_cast<uint32_t>(data[i]);
        for (int bit = 0; bit < 8; ++bit) {
            if ((crc & 1U) != 0U) {
                crc = (crc >> 1U) ^ 0xEDB88320U;
            } else {
                crc >>= 1U;
            }
        }
    }
    return crc ^ 0xFFFFFFFFU;
}

}
