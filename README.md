# すはだカメラ

広告なしの美肌カメラ。ブラウザだけで動く静的サイトで、写真はサーバーに送らず端末の中で処理します。

## 公開のしかた

このフォルダの中身をリポジトリの一番上に置き、GitHub の Settings → Pages で「Deploy from a branch」と `main` / `(root)` を選びます。ビルドは不要です。カメラは HTTPS のページでだけ動きます。

## 手元で動かす

`npx http-server .` を実行して、表示された localhost のアドレスを開きます。

## 中身

- `index.html` 画面と操作
- `engine.js` 補正と書き出し (WebGL2)
- `burst.js` 撮影時に連続したコマを重ねてざらつきを減らす
- `vendor/` 顔の検出に使う MediaPipe Tasks Vision 0.10.21 と Face Landmarker、Selfie Segmenter の各モデル (Google、Apache License 2.0。`vendor/LICENSE-mediapipe.txt`)。モデルは JSON に入れた base64 に変換しています。

文字の表示に Google Fonts を読み込みます。写真や設定は送りません。
