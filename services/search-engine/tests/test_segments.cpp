#include <gtest/gtest.h>
#include "crawlscope/segment_manager.hpp"
#include <atomic>
#include <filesystem>
#include <thread>

namespace {

std::filesystem::path make_temp_dir(const std::string& name) {
    auto dir = std::filesystem::temp_directory_path() / ("crawlscope_seg_" + name);
    std::filesystem::remove_all(dir);
    std::filesystem::create_directories(dir);
    return dir;
}

}

TEST(SegmentManagerTest, PublishesMultipleSegmentsAndSearchesGlobally) {
    auto dir = make_temp_dir("multi");
    crawlscope::SegmentManager manager(dir, true);

    auto v1 = manager.publish_segment({
        {1, "https://react.dev/1", "React State", "React state hooks guide", 100, "State"},
        {2, "https://react.dev/2", "React Effects", "React useEffect lifecycle", 200, "Effects"}
    });
    auto v2 = manager.publish_segment({
        {3, "https://nodejs.org/1", "Node Event Loop", "Node event loop guide", 300, "Loop"}
    });

    EXPECT_EQ(v1, 1U);
    EXPECT_EQ(v2, 2U);

    auto st = manager.stats();
    EXPECT_EQ(st.segment_count, 2U);
    EXPECT_EQ(st.live_documents, 3U);

    auto res = manager.search("guide");
    EXPECT_EQ(res.total_hits, 2U);
    EXPECT_EQ(res.matching_doc_ids, (std::vector<uint64_t>{1, 3}));

    std::filesystem::remove_all(dir);
}

TEST(SegmentManagerTest, HandlesUpdatesAndTombstoneDeletionsWithoutRebuilding) {
    auto dir = make_temp_dir("tombstones");
    crawlscope::SegmentManager manager(dir, true);

    manager.publish_segment({
        {1, "https://a.test/1", "V1 Title", "legacy alpha content", 100},
        {2, "https://a.test/2", "Doc Two", "beta gamma content", 100}
    });

    manager.publish_segment({
        {1, "https://a.test/1", "V2 Title", "modern omega content", 200}
    });

    EXPECT_EQ(manager.stats().live_documents, 2U);
    EXPECT_EQ(manager.search("legacy").total_hits, 0U);
    auto modern = manager.search("modern");
    ASSERT_EQ(modern.total_hits, 1U);
    EXPECT_EQ(modern.hits[0].title, "V2 Title");

    manager.delete_document(2);
    EXPECT_EQ(manager.stats().live_documents, 1U);
    EXPECT_EQ(manager.search("beta").total_hits, 0U);

    {
        crawlscope::SegmentManager reloaded(dir, true);
        EXPECT_EQ(reloaded.stats().live_documents, 1U);
        EXPECT_EQ(reloaded.search("legacy").total_hits, 0U);
        EXPECT_EQ(reloaded.search("beta").total_hits, 0U);
        EXPECT_EQ(reloaded.search("modern").total_hits, 1U);
    }

    std::filesystem::remove_all(dir);
}

TEST(SegmentManagerTest, CompactsSegmentsDropsTombstonesAndProtectsActiveReaders) {
    auto dir = make_temp_dir("compaction");
    crawlscope::SegmentManager manager(dir, true);

    manager.publish_segment({
        {1, "https://a.test/1", "One", "rust systems programming", 100},
        {2, "https://a.test/2", "Two", "python scripting", 100}
    });
    manager.publish_segment({
        {3, "https://a.test/3", "Three", "cpp systems engine", 200}
    });
    manager.delete_document(2);

    auto active_reader = manager.acquire_snapshot();
    EXPECT_EQ(active_reader->version, 3U);
    EXPECT_TRUE(std::filesystem::exists(dir / "seg_000001.csidx"));
    EXPECT_TRUE(std::filesystem::exists(dir / "seg_000002.csidx"));

    auto v4 = manager.compact_all();
    EXPECT_EQ(v4, 4U);

    auto st_during_read = manager.stats();
    EXPECT_EQ(st_during_read.segment_count, 1U);
    EXPECT_EQ(st_during_read.tombstone_count, 0U);
    EXPECT_EQ(st_during_read.live_documents, 2U);
    EXPECT_EQ(st_during_read.retired_pending_count, 2U);
    EXPECT_TRUE(std::filesystem::exists(dir / "seg_000001.csidx"));
    EXPECT_TRUE(std::filesystem::exists(dir / "seg_000002.csidx"));

    EXPECT_EQ(active_reader->segment_count(), 2U);
    EXPECT_EQ(active_reader->live_document_count(), 2U);

    active_reader.reset();
    std::size_t retired = manager.retire_unused_segments();
    EXPECT_EQ(retired, 2U);
    EXPECT_FALSE(std::filesystem::exists(dir / "seg_000001.csidx"));
    EXPECT_FALSE(std::filesystem::exists(dir / "seg_000002.csidx"));
    EXPECT_TRUE(std::filesystem::exists(dir / "seg_000003.csidx"));

    auto after_compact = manager.search("systems");
    EXPECT_EQ(after_compact.matching_doc_ids, (std::vector<uint64_t>{1, 3}));
    EXPECT_EQ(manager.search("python").total_hits, 0U);

    std::filesystem::remove_all(dir);
}

TEST(SegmentManagerTest, ServesConsistentReadsDuringConcurrentWritesAndCompaction) {
    auto dir = make_temp_dir("concurrent");
    crawlscope::SegmentManager manager(dir, true);

    manager.publish_segment({
        {1, "https://a.test/1", "Seed", "search engine core", 100}
    });

    std::atomic<bool> done{false};
    std::atomic<int> read_failures{0};

    std::thread reader([&]() {
        while (!done.load()) {
            auto res = manager.search("search");
            if (res.total_hits == 0) {
                read_failures.fetch_add(1);
            }
        }
    });

    for (uint64_t i = 2; i <= 6; ++i) {
        manager.publish_segment({
            {i, "https://a.test/" + std::to_string(i), "Doc", "search segment " + std::to_string(i), 200}
        });
        if (i % 2 == 0) {
            manager.compact_all();
        }
    }

    done.store(true);
    reader.join();

    EXPECT_EQ(read_failures.load(), 0);
    EXPECT_EQ(manager.stats().live_documents, 6U);

    std::filesystem::remove_all(dir);
}
