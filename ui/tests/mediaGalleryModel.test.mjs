import assert from "node:assert/strict";
import test from "node:test";
import {
  appendMediaAssetBlockToTree,
  buildCategorySubtree,
  buildMediaCategories,
  collectMediaGalleryTags,
  extractDomain,
  extractMediaGalleryItems,
  filterMediaGalleryItems,
  patchMediaAssetBlockInTree,
  removeMediaAssetBlockInTree,
  selectCategoryItems,
} from "../src/notes/mediaGalleryModel.ts";

const sampleBlocks = [
  { id: "intro", type: "callout", content: [{ type: "text", text: "说明" }] },
  {
    id: "m1",
    type: "mediaAsset",
    props: {
      kind: "social",
      src: "https://www.xiaohongshu.com/explore/123",
      linkUrl: "https://www.xiaohongshu.com/explore/123",
      platform: "小红书",
      summary: "遥操作笔记",
      name: "灵巧手遥操作",
      caption: "灵巧手遥操作",
      sourceLabel: "Edge",
      folderPath: "AI/MCP",
      tags: "AI, MCP",
      favorite: true,
      archived: false,
    },
  },
  {
    id: "m2",
    type: "mediaAsset",
    props: {
      kind: "image",
      src: "/api/projects/p1/files/file?path=img.png",
      name: "img.png",
      caption: "训练曲线",
      sourceLabel: "产物",
      tags: "实验",
      favorite: false,
      archived: true,
    },
  },
  {
    id: "wrap",
    type: "toggle",
    children: [
      {
        id: "m3",
        type: "mediaAsset",
        props: {
          kind: "video",
          src: "/__notes/assets/demo.mp4",
          name: "demo.mp4",
          caption: "",
          sourceLabel: "本地上传",
          folderPath: "AI/对话",
        },
      },
    ],
  },
];

test("extractDomain strips www and ignores local/data URLs", () => {
  assert.equal(extractDomain("https://www.github.com/karakeep-app/karakeep"), "github.com");
  assert.equal(extractDomain("/api/projects/1/files/file"), "");
  assert.equal(extractDomain("data:image/png;base64,abc"), "");
});

test("extractMediaGalleryItems extracts folder hierarchy and visual flags", () => {
  const items = extractMediaGalleryItems(sampleBlocks);
  assert.equal(items.length, 3);
  assert.equal(items[0].id, "m1");
  assert.equal(items[0].topCategory, "AI");
  assert.deepEqual(items[0].folderSegments, ["AI", "MCP"]);
  assert.equal(items[0].hasVisualMedia, false);
  assert.equal(items[1].hasVisualMedia, true);
  assert.equal(items[2].hasVisualMedia, true);
});

test("buildMediaCategories and buildCategorySubtree build 3-column tree cleanly", () => {
  const items = extractMediaGalleryItems(sampleBlocks);
  const cats = buildMediaCategories(items);
  assert.ok(cats.some((c) => c.key === "all" && c.count === 2));
  assert.ok(cats.some((c) => c.key === "cat:AI" && c.count === 2));
  assert.ok(cats.some((c) => c.key === "archived" && c.count === 1));

  const aiItems = selectCategoryItems(items, "cat:AI");
  const tree = buildCategorySubtree(aiItems, "cat:AI");
  assert.equal(tree.children.length, 2);
  assert.deepEqual(
    new Set(tree.children.map((c) => c.name)),
    new Set(["MCP", "对话"]),
  );
});

test("filterMediaGalleryItems and collectMediaGalleryTags still work", () => {
  const items = extractMediaGalleryItems(sampleBlocks);
  assert.equal(
    filterMediaGalleryItems(items, { status: "inbox", kind: "all", tag: null, query: "" }).length,
    2,
  );
  const tags = collectMediaGalleryTags(items);
  assert.ok(tags.some((t) => t.tag === "AI" && t.count === 1));
});

test("tree patch, remove, and append preserve non-media blocks", () => {
  const patched = patchMediaAssetBlockInTree(sampleBlocks, "m3", { favorite: true, caption: "机械臂演示" });
  const itemsAfterPatch = extractMediaGalleryItems(patched);
  assert.equal(itemsAfterPatch[2].favorite, true);
  assert.equal(itemsAfterPatch[2].caption, "机械臂演示");
  assert.equal(patched[0].id, "intro");

  const { blocks: afterRemove, removed } = removeMediaAssetBlockInTree(patched, "m3");
  assert.equal(removed?.id, "m3");
  assert.equal(extractMediaGalleryItems(afterRemove).length, 2);

  const appended = appendMediaAssetBlockToTree(afterRemove, {
    id: "m4",
    type: "mediaAsset",
    props: { kind: "image", src: "/__notes/assets/new.png", name: "new.png" },
  });
  assert.equal(extractMediaGalleryItems(appended).length, 3);
});
