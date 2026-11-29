// Danh mục Yahoo! Auctions và tên tiếng Việt dịch sẵn.
// TOP_CATEGORIES: danh mục cấp 1 (mã của Yahoo, tên tiếng Việt, biểu tượng). Danh mục con được học từ Yahoo.
// CATEGORY_VI: từ điển tên tiếng Nhật -> tiếng Việt cho các danh mục thường gặp. Tên chưa có trong từ điển được
// dịch tự động (nếu máy chủ dịch được) và admin sửa được trong trang quản trị.

export const TOP_CATEGORIES = [
  { id: 23000, vi: 'Thời trang', ja: 'ファッション', icon: '👗' },
  { id: 23140, vi: 'Phụ kiện, đồng hồ', ja: 'アクセサリー、時計', icon: '⌚' },
  { id: 23632, vi: 'Điện tử, AV, máy ảnh', ja: '家電、AV、カメラ', icon: '📷' },
  { id: 23336, vi: 'Máy tính', ja: 'パソコン', icon: '💻' },
  { id: 25464, vi: 'Đồ chơi, game', ja: 'おもちゃ、ゲーム', icon: '🎮' },
  { id: 24242, vi: 'Sở thích, văn hóa', ja: 'ホビー、カルチャー', icon: '🎨' },
  { id: 20000, vi: 'Đồ cổ, sưu tầm', ja: 'アンティーク、コレクション', icon: '🏺' },
  { id: 20060, vi: 'Truyện tranh, đồ anime', ja: 'コミック、アニメグッズ', icon: '🦸' },
  { id: 21600, vi: 'Sách, tạp chí', ja: '本、雑誌', icon: '📚' },
  { id: 22152, vi: 'Âm nhạc', ja: '音楽', icon: '🎵' },
  { id: 21964, vi: 'Phim, video', ja: '映画、ビデオ', icon: '🎬' },
  { id: 24698, vi: 'Thể thao, dã ngoại', ja: 'スポーツ、レジャー', icon: '⛳' },
  { id: 26318, vi: 'Ô tô, xe máy', ja: '自動車、オートバイ', icon: '🚗' },
  { id: 42177, vi: 'Làm đẹp, sức khỏe', ja: 'ビューティー、ヘルスケア', icon: '💄' },
  { id: 24198, vi: 'Nhà cửa, nội thất', ja: '住まい、インテリア', icon: '🛋' },
  { id: 24202, vi: 'Đồ cho bé', ja: 'ベビー用品', icon: '🍼' },
  { id: 23976, vi: 'Thực phẩm, đồ uống', ja: '食品、飲料', icon: '🍱' },
  { id: 26086, vi: 'Hoa, cây cảnh', ja: '花、園芸', icon: '🌷' },
  { id: 22896, vi: 'Văn phòng, cửa hàng', ja: '事務、店舗用品', icon: '🗂' },
  { id: 2084043920, vi: 'Vé, phiếu, đặt phòng', ja: 'チケット、金券、宿泊予約', icon: '🎫' },
];

const PAIRS = `
ファッション|Thời trang
アクセサリー、時計|Phụ kiện, đồng hồ
家電、AV、カメラ|Điện tử, AV, máy ảnh
パソコン|Máy tính
おもちゃ、ゲーム|Đồ chơi, game
ホビー、カルチャー|Sở thích, văn hóa
アンティーク、コレクション|Đồ cổ, sưu tầm
コミック、アニメグッズ|Truyện tranh, đồ anime
本、雑誌|Sách, tạp chí
音楽|Âm nhạc
映画、ビデオ|Phim, video
スポーツ、レジャー|Thể thao, dã ngoại
自動車、オートバイ|Ô tô, xe máy
ビューティー、ヘルスケア|Làm đẹp, sức khỏe
住まい、インテリア|Nhà cửa, nội thất
ベビー用品|Đồ cho bé
食品、飲料|Thực phẩm, đồ uống
花、園芸|Hoa, cây cảnh
事務、店舗用品|Văn phòng, cửa hàng
チケット、金券、宿泊予約|Vé, phiếu, đặt phòng
タレントグッズ|Đồ thần tượng, người nổi tiếng
ペット、生き物|Thú cưng, sinh vật
不動産|Bất động sản
その他|Khác
すべて|Tất cả
オークション|Đấu giá

ブランド別|Theo thương hiệu
レディースファッション|Thời trang nữ
メンズファッション|Thời trang nam
キッズ、ベビーファッション|Thời trang trẻ em, em bé
ファッション小物|Phụ kiện thời trang
ブランド腕時計|Đồng hồ hàng hiệu
バッグ|Túi xách
財布|Ví
靴|Giày
レディースシューズ|Giày nữ
メンズシューズ|Giày nam
トップス|Áo
ボトムス|Quần, váy
ワンピース|Váy liền
ジャケット、上着|Áo khoác
コート|Áo choàng
スーツ|Com-lê
スカート|Chân váy
パンツ|Quần
ジーンズ|Quần jeans
Tシャツ|Áo phông
シャツ|Áo sơ mi
ニット、セーター|Áo len
パーカ|Áo hoodie
着物、浴衣|Kimono, yukata
水着|Đồ bơi
下着、ルームウエア|Đồ lót, đồ ngủ
帽子|Mũ
ベルト|Thắt lưng
ネクタイ|Cà vạt
手袋|Găng tay
マフラー|Khăn quàng
ストール|Khăn choàng
サングラス|Kính râm
メガネ|Kính mắt
傘|Ô
ハンカチ|Khăn tay
キーケース|Ví đựng chìa khóa
名刺入れ、カードケース|Ví danh thiếp, ví thẻ

アクセサリー|Trang sức
ブランドアクセサリー|Trang sức hàng hiệu
ネックレス|Dây chuyền
ペンダント|Mặt dây chuyền
ブレスレット|Vòng tay
リング|Nhẫn
指輪|Nhẫn
ピアス|Bông tai (xỏ)
イヤリング|Bông tai (kẹp)
ブローチ|Ghim cài áo
ジュエリー|Trang sức đá quý
腕時計|Đồng hồ đeo tay
メンズ腕時計|Đồng hồ nam
レディース腕時計|Đồng hồ nữ
懐中時計|Đồng hồ bỏ túi
置き時計、掛け時計|Đồng hồ để bàn, treo tường
時計|Đồng hồ
アナログ（自動巻き）|Cơ (tự động)
アナログ（手巻き）|Cơ (lên dây tay)
アナログ（クォーツ式）|Kim (quartz)
デジタル|Điện tử
ルース|Đá rời
天然石|Đá tự nhiên
パワーストーン|Đá phong thủy

家電|Đồ điện gia dụng
生活家電|Gia dụng
キッチン家電|Thiết bị nhà bếp
季節、空調家電|Điều hòa, quạt, sưởi
美容、健康家電|Thiết bị làm đẹp, sức khỏe
オーディオ機器|Thiết bị âm thanh
ポータブルオーディオ|Âm thanh di động
ヘッドホン、イヤホン|Tai nghe
スピーカー|Loa
アンプ|Ampli
テレビ、映像機器|TV, thiết bị hình ảnh
テレビ|TV
プロジェクター|Máy chiếu
ブルーレイレコーダー|Đầu ghi Blu-ray
カメラ、光学機器|Máy ảnh, quang học
デジタルカメラ|Máy ảnh kỹ thuật số
デジタル一眼|Máy ảnh DSLR/mirrorless
フィルムカメラ|Máy ảnh phim
レンズ|Ống kính
ビデオカメラ|Máy quay video
双眼鏡|Ống nhòm
望遠鏡|Kính thiên văn
携帯電話、スマートフォン|Điện thoại, smartphone
スマートフォン本体|Điện thoại (máy)
スマートフォンアクセサリー|Phụ kiện điện thoại
タブレット|Máy tính bảng
電話機|Điện thoại bàn
冷蔵庫|Tủ lạnh
洗濯機|Máy giặt
掃除機|Máy hút bụi
炊飯器|Nồi cơm điện
電子レンジ|Lò vi sóng
照明|Đèn chiếu sáng
電池、充電器|Pin, sạc

ノートブック、ノートパソコン|Laptop
デスクトップ|Máy tính để bàn
Mac|Mac
Windows|Windows
タブレットPC|Máy tính bảng
周辺機器|Thiết bị ngoại vi
PCパーツ|Linh kiện PC
CPU|CPU
メモリー|RAM
マザーボード|Bo mạch chủ
グラフィックボード、ビデオカード|Card đồ họa
電源ユニット|Nguồn máy tính
ストレージ|Ổ lưu trữ
SSD|SSD
ハードディスクドライブ|Ổ cứng HDD
ディスプレイ、モニター|Màn hình
キーボード|Bàn phím
マウス|Chuột
プリンター|Máy in
ネットワーク機器|Thiết bị mạng
ソフトウエア|Phần mềm
ソフトウェア|Phần mềm
アクセサリー、サプライ|Phụ kiện, vật tư

ゲーム|Game
テレビゲーム|Máy & game console
家庭用ゲーム本体|Máy chơi game
家庭用ゲームソフト|Đĩa/băng game
ニンテンドースイッチ|Nintendo Switch
ニンテンドースイッチソフト|Game Nintendo Switch
ニンテンドースイッチ本体|Máy Nintendo Switch
ニンテンドースイッチ2|Nintendo Switch 2
プレイステーション5|PlayStation 5
プレイステーション4|PlayStation 4
プレイステーション3|PlayStation 3
プレイステーション2|PlayStation 2
プレイステーション|PlayStation
PS Vita|PS Vita
Xbox Series X/S|Xbox Series X/S
Xbox One|Xbox One
ニンテンドー3DS|Nintendo 3DS
ニンテンドーDS|Nintendo DS
Wii U|Wii U
Wii|Wii
ゲームキューブ|GameCube
ニンテンドウ64|Nintendo 64
スーパーファミコン|Super Famicom
ファミコン|Famicom
ゲームボーイ|Game Boy
ゲームボーイアドバンス|Game Boy Advance
セガサターン|Sega Saturn
メガドライブ|Mega Drive
ドリームキャスト|Dreamcast
PCエンジン|PC Engine
ネオジオ|Neo Geo
携帯用ゲーム本体|Máy game cầm tay
携帯用ゲームソフト|Game cầm tay
周辺機器|Thiết bị ngoại vi
攻略本|Sách hướng dẫn game
アーケードゲーム|Game arcade
トレーディングカードゲーム|Thẻ bài sưu tập (TCG)
ポケモンカードゲーム|Thẻ Pokémon
遊戯王|Yu-Gi-Oh!
遊☆戯☆王|Yu-Gi-Oh!
マジック：ザ・ギャザリング|Magic: The Gathering
デュエルマスターズ|Duel Masters
ワンピースカードゲーム|Thẻ One Piece
ヴァイスシュヴァルツ|Weiss Schwarz
ボードゲーム|Board game
パズル|Xếp hình
おもちゃ|Đồ chơi
キャラクターグッズ|Đồ nhân vật
ぬいぐるみ|Thú nhồi bông
人形|Búp bê
人形、キャラクタードール|Búp bê, figure nhân vật
フィギュア|Figure
ミニカー|Xe mô hình
ラジコン|Đồ chơi điều khiển
知育玩具|Đồ chơi giáo dục
ブロック|Đồ chơi lắp ghép
レゴ|LEGO
LEGO|LEGO
ミニ四駆|Mini 4WD
ベイブレード|Beyblade
ガチャガチャ|Gacha
食玩|Đồ chơi kèm kẹo
特撮|Tokusatsu
超合金|Chogokin
変身ベルト|Thắt lưng biến hình
ゾイド|Zoids
トミカ|Tomica
プラレール|Plarail
シルバニアファミリー|Sylvanian Families
リカちゃん|Licca-chan
バービー|Barbie
ドール|Búp bê

ホビーラジコン|Mô hình điều khiển
模型、プラモデル|Mô hình, Gunpla
プラモデル|Mô hình lắp ráp
ガンプラ|Gunpla
鉄道模型|Tàu mô hình
Nゲージ|Khổ N
HOゲージ|Khổ HO
楽器、器材|Nhạc cụ, thiết bị
ギター|Guitar
エレキギター|Guitar điện
アコースティックギター|Guitar acoustic
ベース|Bass
鍵盤楽器|Nhạc cụ phím
電子ピアノ|Piano điện
シンセサイザー|Synthesizer
ドラム|Trống
管楽器|Nhạc cụ hơi
弦楽器|Nhạc cụ dây
和楽器|Nhạc cụ Nhật
エフェクター|Effect (phơ)
アンプ|Ampli
DJ機器|Thiết bị DJ
レコーディング機材|Thiết bị thu âm
美術品|Mỹ thuật
絵画|Tranh
版画|Tranh in
書|Thư pháp
彫刻、オブジェ|Điêu khắc
写真|Ảnh
工芸品|Đồ thủ công
陶芸|Gốm sứ
漆芸|Sơn mài
ガラス|Thủy tinh
手芸、ハンドクラフト|Đồ thủ công, handmade
ハンドメイド|Handmade
ビーズ|Hạt cườm
生地、布|Vải
ミシン|Máy may
囲碁、将棋|Cờ vây, cờ Shogi
麻雀|Mạt chược
トランプ|Bài tây
アウトドア|Dã ngoại
釣り|Câu cá
キャンプ|Cắm trại
楽器|Nhạc cụ
コレクション|Sưu tầm
アート|Nghệ thuật

アンティーク|Đồ cổ
骨董品|Đồ cổ
貨幣|Tiền xu, tiền giấy
硬貨|Tiền xu
紙幣|Tiền giấy
切手、官製はがき|Tem, bưu thiếp
切手|Tem
はがき|Bưu thiếp
印刷物|Ấn phẩm
ポスター|Áp phích
雑貨|Đồ tạp hóa
時代物|Đồ cổ thời xưa
民芸品|Đồ thủ công dân gian
仏教美術|Mỹ thuật Phật giáo
茶道具|Dụng cụ trà đạo
武具|Võ cụ
刀剣|Kiếm
日本刀|Kiếm Nhật
陶磁器|Gốm sứ
中国美術|Mỹ thuật Trung Quốc
西洋美術|Mỹ thuật phương Tây
ノベルティグッズ|Hàng khuyến mại
広告、ノベルティグッズ|Quảng cáo, hàng khuyến mại
ディズニー|Disney
サンリオ|Sanrio
ハローキティ|Hello Kitty
スヌーピー|Snoopy
ジブリ|Ghibli

コミック|Truyện tranh
漫画|Truyện tranh
全巻セット|Trọn bộ
少年|Shounen
少女|Shoujo
青年|Seinen
アニメグッズ|Đồ anime
アニメ|Anime
同人誌|Doujinshi
同人|Doujin
セル画|Cel anime
原画|Bản vẽ gốc
ポケットモンスター|Pokémon
ドラゴンボール|Dragon Ball
ONE PIECE|One Piece
ワンピース|One Piece
鬼滅の刃|Kimetsu no Yaiba
呪術廻戦|Jujutsu Kaisen
ガンダム|Gundam
エヴァンゲリオン|Evangelion
美少女戦士セーラームーン|Sailor Moon
ウルトラマン|Ultraman
仮面ライダー|Kamen Rider
スーパー戦隊|Super Sentai
ゴジラ|Godzilla
スター・ウォーズ|Star Wars
マーベル|Marvel
ちいかわ|Chiikawa
ホロライブ|Hololive
にじさんじ|Nijisanji

本|Sách
雑誌|Tạp chí
文学、小説|Văn học, tiểu thuyết
ビジネス、経済|Kinh doanh, kinh tế
人文、社会|Nhân văn, xã hội
科学、テクノロジー|Khoa học, công nghệ
コンピュータとインターネット|Máy tính và Internet
語学、辞書|Ngoại ngữ, từ điển
アート、エンターテインメント|Nghệ thuật, giải trí
趣味、スポーツ、実用|Sở thích, thể thao, thực dụng
住まい、暮らし、子育て|Nhà cửa, đời sống, nuôi con
健康と医学|Sức khỏe, y học
旅行、レジャー|Du lịch, giải trí
絵本|Sách tranh
児童書|Sách thiếu nhi
写真集|Sách ảnh
アイドル写真集|Sách ảnh thần tượng
画集|Artbook
参考書|Sách tham khảo
専門書|Sách chuyên ngành
古書|Sách cổ
洋書|Sách ngoại văn
ムック|Mook
カタログ|Catalog
地図、旅行ガイド|Bản đồ, sách du lịch
料理|Nấu ăn
ファッション誌|Tạp chí thời trang

CD|CD
レコード|Đĩa than
DVD|DVD
ブルーレイ|Blu-ray
カセットテープ|Băng cát-xét
邦楽|Nhạc Nhật
洋楽|Nhạc nước ngoài
アニメ、ゲーム|Anime, game
クラシック|Cổ điển
ジャズ|Jazz
ロック、ポップス|Rock, pop
ヒップホップ|Hip-hop
演歌|Enka
K-POP、アジア|K-pop, châu Á
サウンドトラック|Nhạc phim
ミュージシャン|Nghệ sĩ âm nhạc
楽譜|Bản nhạc

映画|Phim
ビデオ|Video
日本映画|Phim Nhật
外国映画|Phim nước ngoài
アニメーション|Hoạt hình
テレビドラマ|Phim truyền hình
映画関連グッズ|Đồ liên quan phim
パンフレット|Tập sách giới thiệu (pamphlet)
VHS|VHS

ゴルフ|Golf
クラブ|Gậy
ドライバー|Gậy driver
アイアン|Gậy sắt
パター|Gậy putter
ゴルフボール|Bóng golf
ゴルフバッグ|Túi golf
ウエア|Trang phục
野球|Bóng chày
サッカー、フットサル|Bóng đá, futsal
テニス|Quần vợt
バドミントン|Cầu lông
卓球|Bóng bàn
バスケットボール|Bóng rổ
バレーボール|Bóng chuyền
スキー、スノーボード|Trượt tuyết, snowboard
スノーボード|Snowboard
スキー|Trượt tuyết
サーフィン|Lướt sóng
自転車、サイクリング|Xe đạp
自転車|Xe đạp
ロードバイク|Xe đạp đua
マウンテンバイク|Xe đạp địa hình
ランニング|Chạy bộ
トレーニング、エクササイズ|Tập luyện, thể dục
フィットネス|Thể hình
格闘技|Võ thuật
武道|Võ đạo
登山|Leo núi
スポーツ別|Theo môn thể thao
記念品、関連グッズ|Đồ lưu niệm thể thao
レジャー|Giải trí
旅行用品|Đồ du lịch

自動車|Ô tô
オートバイ|Xe máy
パーツ|Phụ tùng
自動車パーツ|Phụ tùng ô tô
オートバイパーツ|Phụ tùng xe máy
タイヤ、ホイール|Lốp, mâm
タイヤ|Lốp
ホイール|Mâm xe
カーナビ|Thiết bị dẫn đường
カーオーディオ|Âm thanh xe hơi
アクセサリー|Phụ kiện
工具|Dụng cụ
メンテナンス|Bảo dưỡng
ヘルメット|Mũ bảo hiểm
ライディングウエア|Đồ đi xe máy
カタログ、マニュアル|Catalog, sách hướng dẫn
外車|Xe nhập khẩu
国産車|Xe Nhật
トヨタ|Toyota
ホンダ|Honda
日産|Nissan
スズキ|Suzuki
ヤマハ|Yamaha
カワサキ|Kawasaki
マツダ|Mazda
スバル|Subaru
三菱|Mitsubishi
ダイハツ|Daihatsu

コスメ、美容|Mỹ phẩm, làm đẹp
コスメ|Mỹ phẩm
スキンケア|Dưỡng da
基礎化粧品|Mỹ phẩm dưỡng da
メイクアップ|Trang điểm
香水、フレグランス|Nước hoa
香水|Nước hoa
ヘアケア|Chăm sóc tóc
ネイル|Làm móng
ボディケア|Chăm sóc cơ thể
健康用品|Đồ sức khỏe
介護用品|Đồ chăm sóc người già
衛生日用品|Đồ vệ sinh hằng ngày
サプリメント|Thực phẩm chức năng
ダイエット|Ăn kiêng
マッサージ|Massage
コンタクトレンズ|Kính áp tròng

家具|Đồ nội thất
インテリア小物|Đồ trang trí
寝具|Chăn ga gối
キッチン、食器|Nhà bếp, bát đĩa
食器|Bát đĩa
キッチン|Nhà bếp
調理器具|Dụng cụ nấu ăn
収納家具|Tủ kệ
ソファ|Sofa
テーブル|Bàn
椅子|Ghế
ベッド|Giường
カーテン|Rèm
ラグ、カーペット|Thảm
照明器具|Đèn trang trí
DIY、工具|DIY, dụng cụ
日用品|Đồ dùng hằng ngày
防災|Phòng chống thiên tai
防犯|An ninh
文房具|Văn phòng phẩm
筆記具|Bút viết
万年筆|Bút máy
ボールペン|Bút bi

ベビー服|Quần áo em bé
ベビーカー|Xe đẩy em bé
チャイルドシート|Ghế ô tô trẻ em
抱っこひも|Địu em bé
おむつ|Tã
授乳、食事|Cho bú, ăn dặm
おもちゃ（ベビー）|Đồ chơi em bé
マタニティ|Đồ bầu

食品|Thực phẩm
飲料|Đồ uống
お酒|Rượu bia
酒|Rượu
日本酒|Rượu sake
焼酎|Shochu
ワイン|Rượu vang
ウイスキー|Whisky
ビール|Bia
米、穀物|Gạo, ngũ cốc
野菜|Rau
果物|Hoa quả
肉|Thịt
魚介類|Hải sản
菓子、デザート|Bánh kẹo, tráng miệng
お茶|Trà
コーヒー|Cà phê
調味料|Gia vị
健康食品|Thực phẩm sức khỏe

植物|Cây
観葉植物|Cây cảnh trong nhà
盆栽|Bonsai
多肉植物|Sen đá
サボテン|Xương rồng
ガーデニング|Làm vườn
園芸用品|Đồ làm vườn
種、苗|Hạt giống, cây giống
花|Hoa

事務用品|Văn phòng phẩm
オフィス家具|Nội thất văn phòng
店舗用品|Đồ cửa hàng
業務用|Dùng cho kinh doanh
厨房機器|Thiết bị bếp công nghiệp
工具、DIY用品|Dụng cụ, DIY
電動工具|Dụng cụ điện
包装、梱包用品|Vật liệu đóng gói
金券|Phiếu mua hàng
商品券|Phiếu mua hàng
チケット|Vé
コンサート|Hòa nhạc
スポーツ|Thể thao
演劇、芸能|Kịch, biểu diễn
宿泊予約|Đặt phòng
優待券、割引券|Phiếu ưu đãi, giảm giá
株主優待券|Phiếu ưu đãi cổ đông
テレホンカード|Thẻ điện thoại

男性|Nam
女性|Nữ
メンズ|Nam
レディース|Nữ
キッズ|Trẻ em
ユニセックス|Unisex
新品|Hàng mới
中古|Đã qua sử dụng
ジャンク|Hàng hỏng (junk)
セット|Bộ
まとめ売り|Bán theo lô
本体|Thân máy
その他のブランド|Thương hiệu khác
その他のメーカー|Hãng khác
`;

export const CATEGORY_VI = new Map(
  PAIRS.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => l.split('|')).filter((p) => p.length === 2 && p[0] && p[1]),
);

/** Tên tiếng Việt dịch sẵn của một tên tiếng Nhật (hoặc null). Hiểu cả hậu tố "その他" / "本体". */
export function dictVi(ja) {
  if (!ja) return null;
  const name = String(ja).trim();
  if (CATEGORY_VI.has(name)) return CATEGORY_VI.get(name);
  // Tên chỉ gồm chữ Latin/số (thương hiệu, model…) giữ nguyên.
  if (!/[぀-ヿ㐀-鿿]/.test(name)) return name;
  return null;
}

export const TOP_IDS = new Set(TOP_CATEGORIES.map((c) => String(c.id)));
