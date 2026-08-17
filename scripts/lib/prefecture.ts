// JIS X 0401 prefecture codes (1–47) — the same numbering Rakuten GORA uses
// as `areaCode`. Canonical form is the short Japanese name (no 県/都/府),
// except 北海道 which stays 北海道.

export interface Prefecture {
	areaCode: number;
	canonical: string;
	aliases: string[];
}

export const PREFECTURES: Prefecture[] = [
	{ areaCode: 1, canonical: "北海道", aliases: ["hokkaido", "北海道"] },
	{ areaCode: 2, canonical: "青森", aliases: ["aomori", "青森県", "青森"] },
	{ areaCode: 3, canonical: "岩手", aliases: ["iwate", "岩手県", "岩手"] },
	{ areaCode: 4, canonical: "宮城", aliases: ["miyagi", "宮城県", "宮城"] },
	{ areaCode: 5, canonical: "秋田", aliases: ["akita", "秋田県", "秋田"] },
	{ areaCode: 6, canonical: "山形", aliases: ["yamagata", "山形県", "山形"] },
	{ areaCode: 7, canonical: "福島", aliases: ["fukushima", "福島県", "福島"] },
	{ areaCode: 8, canonical: "茨城", aliases: ["ibaraki", "茨城県", "茨城"] },
	{ areaCode: 9, canonical: "栃木", aliases: ["tochigi", "栃木県", "栃木"] },
	{ areaCode: 10, canonical: "群馬", aliases: ["gunma", "群馬県", "群馬"] },
	{ areaCode: 11, canonical: "埼玉", aliases: ["saitama", "埼玉県", "埼玉"] },
	{ areaCode: 12, canonical: "千葉", aliases: ["chiba", "千葉県", "千葉"] },
	{ areaCode: 13, canonical: "東京", aliases: ["tokyo", "tokyo-to", "東京都", "東京"] },
	{ areaCode: 14, canonical: "神奈川", aliases: ["kanagawa", "神奈川県", "神奈川"] },
	{ areaCode: 15, canonical: "新潟", aliases: ["niigata", "新潟県", "新潟"] },
	{ areaCode: 16, canonical: "富山", aliases: ["toyama", "富山県", "富山"] },
	{ areaCode: 17, canonical: "石川", aliases: ["ishikawa", "石川県", "石川"] },
	{ areaCode: 18, canonical: "福井", aliases: ["fukui", "福井県", "福井"] },
	{ areaCode: 19, canonical: "山梨", aliases: ["yamanashi", "山梨県", "山梨"] },
	{ areaCode: 20, canonical: "長野", aliases: ["nagano", "長野県", "長野"] },
	{ areaCode: 21, canonical: "岐阜", aliases: ["gifu", "岐阜県", "岐阜"] },
	{ areaCode: 22, canonical: "静岡", aliases: ["shizuoka", "静岡県", "静岡"] },
	{ areaCode: 23, canonical: "愛知", aliases: ["aichi", "愛知県", "愛知"] },
	{ areaCode: 24, canonical: "三重", aliases: ["mie", "三重県", "三重"] },
	{ areaCode: 25, canonical: "滋賀", aliases: ["shiga", "滋賀県", "滋賀"] },
	{ areaCode: 26, canonical: "京都", aliases: ["kyoto", "kyoto-fu", "京都府", "京都"] },
	{ areaCode: 27, canonical: "大阪", aliases: ["osaka", "osaka-fu", "大阪府", "大阪"] },
	{ areaCode: 28, canonical: "兵庫", aliases: ["hyogo", "兵庫県", "兵庫"] },
	{ areaCode: 29, canonical: "奈良", aliases: ["nara", "奈良県", "奈良"] },
	{ areaCode: 30, canonical: "和歌山", aliases: ["wakayama", "和歌山県", "和歌山"] },
	{ areaCode: 31, canonical: "鳥取", aliases: ["tottori", "鳥取県", "鳥取"] },
	{ areaCode: 32, canonical: "島根", aliases: ["shimane", "島根県", "島根"] },
	{ areaCode: 33, canonical: "岡山", aliases: ["okayama", "岡山県", "岡山"] },
	{ areaCode: 34, canonical: "広島", aliases: ["hiroshima", "広島県", "広島"] },
	{ areaCode: 35, canonical: "山口", aliases: ["yamaguchi", "山口県", "山口"] },
	{ areaCode: 36, canonical: "徳島", aliases: ["tokushima", "徳島県", "徳島"] },
	{ areaCode: 37, canonical: "香川", aliases: ["kagawa", "香川県", "香川"] },
	{ areaCode: 38, canonical: "愛媛", aliases: ["ehime", "愛媛県", "愛媛"] },
	{ areaCode: 39, canonical: "高知", aliases: ["kochi", "高知県", "高知"] },
	{ areaCode: 40, canonical: "福岡", aliases: ["fukuoka", "福岡県", "福岡"] },
	{ areaCode: 41, canonical: "佐賀", aliases: ["saga", "佐賀県", "佐賀"] },
	{ areaCode: 42, canonical: "長崎", aliases: ["nagasaki", "長崎県", "長崎"] },
	{ areaCode: 43, canonical: "熊本", aliases: ["kumamoto", "熊本県", "熊本"] },
	{ areaCode: 44, canonical: "大分", aliases: ["oita", "大分県", "大分"] },
	{ areaCode: 45, canonical: "宮崎", aliases: ["miyazaki", "宮崎県", "宮崎"] },
	{ areaCode: 46, canonical: "鹿児島", aliases: ["kagoshima", "鹿児島県", "鹿児島"] },
	{ areaCode: 47, canonical: "沖縄", aliases: ["okinawa", "沖縄県", "沖縄"] },
];

const ALIAS_INDEX = new Map<string, Prefecture>();
for (const p of PREFECTURES) {
	ALIAS_INDEX.set(p.canonical, p);
	for (const a of p.aliases) ALIAS_INDEX.set(a.toLowerCase(), p);
}

function toHankaku(s: string): string {
	return s
		.replace(/[Ａ-Ｚａ-ｚ０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
		.replace(/　/g, " ");
}

/**
 * Canonical short prefecture name for identity keys ("千葉", "東京", "北海道").
 * Accepts 千葉県 / 東京都 / Chiba / tokyo. Returns undefined rather than guessing.
 */
export function normalizePrefecture(raw: string | undefined): string | undefined {
	if (!raw) return undefined;
	const trimmed = toHankaku(raw).trim().replace(/\s+/g, "");
	if (!trimmed) return undefined;

	const direct = ALIAS_INDEX.get(trimmed) ?? ALIAS_INDEX.get(trimmed.toLowerCase());
	if (direct) return direct.canonical;

	// "千葉県" / "東京都" / "大阪府" when not already in the alias list via
	// a one-character suffix strip. 北海道 must not lose its 道.
	if (trimmed !== "北海道" && /[都道府県]$/.test(trimmed)) {
		const stem = trimmed.replace(/[都道府県]$/, "");
		const viaStem = ALIAS_INDEX.get(stem) ?? ALIAS_INDEX.get(stem.toLowerCase());
		if (viaStem) return viaStem.canonical;
	}
	return undefined;
}

/** GORA `areaCode` (1–47) for a prefecture name, or undefined if unknown. */
export function areaCodeForPrefecture(raw: string | undefined): string | undefined {
	const canonical = normalizePrefecture(raw);
	if (!canonical) return undefined;
	const p = ALIAS_INDEX.get(canonical);
	return p ? String(p.areaCode) : undefined;
}
