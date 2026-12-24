把你收藏的 30~50 张心头好照片放进这个文件夹，然后在项目根目录运行：

```bash
node tools/ingest.mjs
```

脚本会自动批量识别每张图的题材、几何构图与光影，生成 `data/taste_db.json` 与 `data/taste_profile.md`，首页灵感库和 AI 拍照副驾会自动读取生效。
