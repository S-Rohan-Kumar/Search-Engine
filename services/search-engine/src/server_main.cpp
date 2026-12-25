#include "crawlscope/json.hpp"
#include "crawlscope/segment_manager.hpp"
#include <chrono>
#include <filesystem>
#include <iostream>
#include <string>

namespace {

crawlscope::JsonObject stats_to_json(const crawlscope::SegmentStats& st) {
    crawlscope::JsonObject obj;
    obj["version"] = st.version;
    obj["segmentCount"] = static_cast<uint64_t>(st.segment_count);
    obj["liveDocuments"] = st.live_documents;
    obj["tombstoneCount"] = st.tombstone_count;
    obj["retiredPendingCount"] = static_cast<uint64_t>(st.retired_pending_count);
    return obj;
}

crawlscope::RankingMode parse_ranking_mode(const std::string& mode) {
    if (mode == "doc_id") return crawlscope::RankingMode::DOC_ID;
    if (mode == "tf_idf") return crawlscope::RankingMode::TF_IDF;
    if (mode == "bm25") return crawlscope::RankingMode::BM25;
    return crawlscope::RankingMode::BM25_COMBINED;
}

crawlscope::JsonObject handle_request(
    crawlscope::SegmentManager& manager,
    const crawlscope::JsonValue& req
) {
    const auto* id_val = req.get("id");
    std::string req_id = id_val ? id_val->as_string("") : "";

    crawlscope::JsonObject resp;
    resp["id"] = req_id;

    const auto* op_val = req.get("op");
    if (!op_val || !op_val->is_string()) {
        resp["ok"] = false;
        resp["error"] = "Missing 'op' field";
        return resp;
    }

    const std::string op = op_val->as_string();

    if (op == "stats") {
        resp["ok"] = true;
        resp["stats"] = stats_to_json(manager.stats());
        return resp;
    }

    if (op == "index") {
        const auto* docs_val = req.get("docs");
        if (!docs_val || !docs_val->is_array()) {
            resp["ok"] = false;
            resp["error"] = "Missing 'docs' array";
            return resp;
        }
        std::vector<crawlscope::DocumentInput> docs;
        for (const auto& item : docs_val->as_array()) {
            if (!item.is_object()) continue;
            crawlscope::DocumentInput doc;
            doc.doc_id = item.get("docId") ? item.get("docId")->as_uint64(0) : 0;
            doc.url = item.get("url") ? item.get("url")->as_string("") : "";
            doc.title = item.get("title") ? item.get("title")->as_string("") : "";
            doc.content = item.get("content") ? item.get("content")->as_string("") : "";
            doc.fetched_at = item.get("fetchedAt") ? item.get("fetchedAt")->as_uint64(0) : 0;
            doc.headings = item.get("headings") ? item.get("headings")->as_string("") : "";
            if (doc.doc_id > 0) {
                docs.push_back(std::move(doc));
            }
        }
        auto version = manager.publish_segment(docs);
        resp["ok"] = true;
        resp["version"] = version;
        resp["indexedCount"] = static_cast<uint64_t>(docs.size());
        resp["stats"] = stats_to_json(manager.stats());
        return resp;
    }

    if (op == "delete") {
        const auto* ids_val = req.get("docIds");
        std::vector<uint64_t> ids;
        if (ids_val && ids_val->is_array()) {
            for (const auto& item : ids_val->as_array()) {
                uint64_t doc_id = item.as_uint64(0);
                if (doc_id > 0) {
                    ids.push_back(doc_id);
                }
            }
        }
        auto version = manager.delete_documents(ids);
        resp["ok"] = true;
        resp["version"] = version;
        resp["stats"] = stats_to_json(manager.stats());
        return resp;
    }

    if (op == "compact") {
        auto version = manager.compact_all();
        auto retired = manager.retire_unused_segments();
        resp["ok"] = true;
        resp["version"] = version;
        resp["retiredCount"] = static_cast<uint64_t>(retired);
        resp["stats"] = stats_to_json(manager.stats());
        return resp;
    }

    if (op == "search") {
        const std::string query = req.get("query") ? req.get("query")->as_string("") : "";
        crawlscope::QueryOptions opts;
        opts.offset = static_cast<std::size_t>(req.get("offset") ? req.get("offset")->as_uint64(0) : 0);
        opts.limit = static_cast<std::size_t>(req.get("limit") ? req.get("limit")->as_uint64(10) : 10);
        opts.include_explanation = req.get("includeExplanation") ? req.get("includeExplanation")->as_bool(false) : false;

        if (const auto* df = req.get("domainFilter"); df && df->is_string() && !df->as_string().empty()) {
            opts.domain_filter = df->as_string();
        }
        if (const auto* mf = req.get("minFetchedAt"); mf && mf->is_number()) {
            opts.min_fetched_at = mf->as_uint64();
        }
        if (const auto* xf = req.get("maxFetchedAt"); xf && xf->is_number()) {
            opts.max_fetched_at = xf->as_uint64();
        }
        if (const auto* rm = req.get("rankingMode"); rm && rm->is_string()) {
            opts.ranking_mode = parse_ranking_mode(rm->as_string());
        }

        const auto t0 = std::chrono::steady_clock::now();
        auto result = manager.search(query, opts);
        const auto elapsed_us = std::chrono::duration_cast<std::chrono::microseconds>(
            std::chrono::steady_clock::now() - t0
        ).count();

        crawlscope::JsonArray hits_json;
        for (const auto& h : result.hits) {
            crawlscope::JsonObject hit_obj;
            hit_obj["documentId"] = h.doc_id;
            hit_obj["url"] = h.url;
            hit_obj["title"] = h.title;
            hit_obj["fetchedAt"] = h.fetched_at;
            hit_obj["score"] = h.score;

            if (h.explanation.has_value()) {
                crawlscope::JsonObject expl_obj;
                expl_obj["totalScore"] = h.explanation->total_score;
                expl_obj["bodyScore"] = h.explanation->body_score;
                expl_obj["titleScore"] = h.explanation->title_score;
                expl_obj["headingsScore"] = h.explanation->headings_score;
                expl_obj["pagerankScore"] = h.explanation->pagerank_score;

                crawlscope::JsonArray terms_arr;
                for (const auto& t : h.explanation->terms) {
                    crawlscope::JsonObject t_obj;
                    t_obj["term"] = t.term;
                    t_obj["field"] = t.field;
                    t_obj["tf"] = static_cast<uint64_t>(t.tf);
                    t_obj["df"] = t.df;
                    t_obj["idf"] = t.idf;
                    t_obj["docLength"] = static_cast<uint64_t>(t.doc_length);
                    t_obj["avgDocLength"] = t.avg_doc_length;
                    t_obj["score"] = t.score;
                    terms_arr.push_back(crawlscope::JsonValue(std::move(t_obj)));
                }
                expl_obj["terms"] = crawlscope::JsonValue(std::move(terms_arr));
                hit_obj["explanation"] = crawlscope::JsonValue(std::move(expl_obj));
            }

            hits_json.push_back(crawlscope::JsonValue(std::move(hit_obj)));
        }

        resp["ok"] = true;
        resp["totalResults"] = static_cast<uint64_t>(result.total_hits);
        resp["tookUs"] = static_cast<uint64_t>(elapsed_us < 0 ? 0 : elapsed_us);
        resp["hits"] = crawlscope::JsonValue(std::move(hits_json));
        return resp;
    }

    resp["ok"] = false;
    resp["error"] = "Unknown operation: " + op;
    return resp;
}

}

int main(int argc, char** argv) {
    std::filesystem::path index_dir = "./data/index";
    for (int i = 1; i + 1 < argc; ++i) {
        if (std::string(argv[i]) == "--index-dir") {
            index_dir = argv[i + 1];
        }
    }

    crawlscope::SegmentManager manager(index_dir, true);
    std::string line;

    while (std::getline(std::cin, line)) {
        if (line.empty()) {
            continue;
        }
        try {
            auto req = crawlscope::JsonValue::parse(line);
            auto resp = handle_request(manager, req);
            std::cout << crawlscope::JsonValue(std::move(resp)).dump() << "\n" << std::flush;
        } catch (const std::exception& ex) {
            crawlscope::JsonObject err;
            err["ok"] = false;
            err["error"] = std::string(ex.what());
            std::cout << crawlscope::JsonValue(std::move(err)).dump() << "\n" << std::flush;
        }
    }

    return 0;
}
