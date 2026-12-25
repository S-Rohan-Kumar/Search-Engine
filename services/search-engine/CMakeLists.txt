cmake_minimum_required(VERSION 3.20)
project(crawlscope_search_core VERSION 0.1.0 LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

if (MSVC)
    add_compile_options(/W4 /permissive-)
else()
    add_compile_options(-Wall -Wextra -Wpedantic)
endif()

add_library(search_core
    src/search_core.cpp
    src/tokenizer.cpp
    src/varint.cpp
    src/inverted_index.cpp
    src/query_parser.cpp
    src/query_engine.cpp
    src/pagerank.cpp
    src/ranking.cpp
    src/evaluation.cpp
    src/segment_manager.cpp
    src/json.cpp
)

target_include_directories(search_core PUBLIC
    ${CMAKE_CURRENT_SOURCE_DIR}/include
)

add_executable(crawlscope_search
    src/main.cpp
)

target_link_libraries(crawlscope_search PRIVATE search_core)

add_executable(crawlscope_search_server
    src/server_main.cpp
)

target_link_libraries(crawlscope_search_server PRIVATE search_core)

include(FetchContent)
FetchContent_Declare(
    googletest
    GIT_REPOSITORY https://github.com/google/googletest.git
    GIT_TAG        v1.15.2
)
set(gtest_force_shared_crt ON CACHE BOOL "" FORCE)
FetchContent_MakeAvailable(googletest)

enable_testing()

add_executable(search_core_tests
    tests/test_search_core.cpp
    tests/test_inverted_index.cpp
    tests/test_query_engine.cpp
    tests/test_ranking.cpp
    tests/test_segments.cpp
    tests/test_json_protocol.cpp
)

target_link_libraries(search_core_tests PRIVATE
    search_core
    GTest::gtest_main
)

include(GoogleTest)
gtest_discover_tests(search_core_tests)
