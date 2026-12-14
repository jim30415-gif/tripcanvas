/* 18 款貓頭鷹大地色系 SVG 旅遊主題插畫 */
export const PRESET_ARTWORKS = {
  nightmarket: {
    name: '夜市',
    svg: `<svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg" class="w-full h-full">
      <defs><linearGradient id="nmBg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#3D2E23"/><stop offset="100%" stop-color="#5B4333"/></linearGradient></defs>
      <rect width="120" height="120" fill="url(#nmBg)"/>
      <path d="M0 24 Q60 35 120 24" stroke="#E5C59E" stroke-width="2" fill="none"/>
      <ellipse cx="26" cy="39" rx="11" ry="14" fill="#C25D49"/><rect x="22" y="24" width="8" height="4" fill="#E5C59E"/>
      <ellipse cx="60" cy="42" rx="11" ry="14" fill="#D49540"/><rect x="56" y="27" width="8" height="4" fill="#A64B38"/>
      <ellipse cx="94" cy="39" rx="11" ry="14" fill="#C25D49"/><rect x="90" y="24" width="8" height="4" fill="#E5C59E"/>
      <rect x="14" y="64" width="92" height="14" rx="4" fill="#A65D57"/>
      <rect x="20" y="78" width="80" height="36" rx="4" fill="#FAF4EC"/>
      <circle cx="45" cy="96" r="10" fill="#D49540"/><circle cx="75" cy="96" r="10" fill="#C47D4E"/>
      <path d="M40 95 Q45 89 50 95" stroke="#4A382B" stroke-width="2" fill="none"/>
    </svg>`,
  },
  temple: {
    name: '古蹟',
    svg: `<svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg" class="w-full h-full">
      <defs><linearGradient id="tpBg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#EAD8C0"/><stop offset="100%" stop-color="#FBF3E6"/></linearGradient></defs>
      <rect width="120" height="120" fill="url(#tpBg)"/>
      <circle cx="90" cy="28" r="13" fill="#D68C6B" opacity="0.85"/>
      <path d="M14 54 Q60 22 106 54 L94 60 L26 60 Z" fill="#8C483E"/>
      <path d="M26 38 Q60 16 94 38 L86 44 L34 44 Z" fill="#A65D57"/>
      <rect x="30" y="60" width="60" height="40" fill="#FFFDF9"/>
      <rect x="34" y="60" width="7" height="40" fill="#8C483E"/>
      <rect x="79" y="60" width="7" height="40" fill="#8C483E"/>
      <rect x="51" y="72" width="18" height="28" rx="2" fill="#5D4130"/>
      <rect x="16" y="100" width="88" height="12" rx="3" fill="#6B513A"/>
    </svg>`,
  },
  coast: {
    name: '海港',
    svg: `<svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg" class="w-full h-full">
      <defs><linearGradient id="csSky" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#C98A5B"/><stop offset="55%" stop-color="#E4B591"/><stop offset="100%" stop-color="#F6E2C5"/></linearGradient></defs>
      <rect width="120" height="120" fill="url(#csSky)"/>
      <circle cx="60" cy="56" r="18" fill="#FAF0D7"/>
      <rect x="0" y="66" width="120" height="32" fill="#5B758A"/>
      <path d="M0 78 Q30 72 60 78 T120 78 L120 98 L0 98 Z" fill="#496175"/>
      <ellipse cx="60" cy="76" rx="22" ry="3.5" fill="#F6D99B" opacity="0.72"/>
      <path d="M0 94 Q45 86 85 96 T120 92 L120 120 L0 120 Z" fill="#E6D2B5"/>
      <path d="M18 96 L38 74 L52 96 Z" fill="#4A382B"/>
      <rect x="86" y="54" width="6" height="22" fill="#FAF4EC"/>
      <polygon points="84,54 94,54 89,45" fill="#A65D57"/>
    </svg>`,
  },
  mountain: {
    name: '山景',
    svg: `<svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg" class="w-full h-full">
      <defs><linearGradient id="mtSky" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#8A7665"/><stop offset="100%" stop-color="#ECDAC4"/></linearGradient></defs>
      <rect width="120" height="120" fill="url(#mtSky)"/>
      <circle cx="88" cy="30" r="13" fill="#FAF0D7"/>
      <polygon points="0,120 46,38 92,120" fill="#4C6B54"/>
      <polygon points="46,38 35,58 46,54 57,58" fill="#F5EFE6" opacity="0.88"/>
      <polygon points="38,120 88,52 120,120" fill="#5D8065"/>
      <path d="M36 120 Q56 96 50 78 T66 64" stroke="#F5E6CC" stroke-width="3.5" fill="none" stroke-linecap="round"/>
    </svg>`,
  },
  cafe: {
    name: '咖啡館',
    svg: `<svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg" class="w-full h-full">
      <rect width="120" height="120" fill="#F2E6D6"/>
      <path d="M44 36 Q40 26 48 20 M60 34 Q56 24 64 18 M74 36 Q70 26 78 20" stroke="#9A7B5C" stroke-width="3" fill="none" stroke-linecap="round"/>
      <path d="M28 48 H84 V78 A24 24 0 0 1 60 100 H52 A24 24 0 0 1 28 78 Z" fill="#FFFDF9" stroke="#6B513A" stroke-width="4"/>
      <path d="M84 56 H94 A10 10 0 0 1 94 76 H84" fill="none" stroke="#6B513A" stroke-width="4"/>
      <ellipse cx="56" cy="50" rx="24" ry="5" fill="#5B412D"/>
      <rect x="20" y="102" width="76" height="8" rx="4" fill="#9A7B5C"/>
    </svg>`,
  },
  museum: {
    name: '展館',
    svg: `<svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg" class="w-full h-full">
      <rect width="120" height="120" fill="#ECE2D4"/>
      <polygon points="16,48 60,20 104,48" fill="#7D5C43"/>
      <rect x="20" y="48" width="80" height="8" fill="#5D4330"/>
      <rect x="26" y="56" width="10" height="38" fill="#FFFDF9"/>
      <rect x="46" y="56" width="10" height="38" fill="#FFFDF9"/>
      <rect x="64" y="56" width="10" height="38" fill="#FFFDF9"/>
      <rect x="84" y="56" width="10" height="38" fill="#FFFDF9"/>
      <rect x="14" y="94" width="92" height="12" rx="3" fill="#6B513A"/>
      <rect x="8" y="106" width="104" height="8" rx="2" fill="#4A382B"/>
    </svg>`,
  },
  ramen: {
    name: '美食',
    svg: `<svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg" class="w-full h-full">
      <rect width="120" height="120" fill="#F5E6DC"/>
      <line x1="76" y1="18" x2="108" y2="48" stroke="#6B513A" stroke-width="4" stroke-linecap="round"/>
      <line x1="64" y1="22" x2="104" y2="56" stroke="#8C6849" stroke-width="4" stroke-linecap="round"/>
      <ellipse cx="58" cy="60" rx="40" ry="16" fill="#FBF2DF" stroke="#9B4D45" stroke-width="4"/>
      <circle cx="42" cy="58" r="10" fill="#C97F4B"/>
      <circle cx="72" cy="56" r="8" fill="#FFFDF9"/><circle cx="72" cy="56" r="4" fill="#D49540"/>
      <path d="M18 60 A40 38 0 0 0 98 60 Z" fill="#A65D57"/>
      <rect x="42" y="96" width="32" height="8" rx="3" fill="#7D413C"/>
    </svg>`,
  },
  park: {
    name: '森系公園',
    svg: `<svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg" class="w-full h-full">
      <defs><linearGradient id="pkSky" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#DCE6DC"/><stop offset="100%" stop-color="#F5EFE6"/></linearGradient></defs>
      <rect width="120" height="120" fill="url(#pkSky)"/>
      <circle cx="94" cy="24" r="11" fill="#E5C588"/>
      <path d="M0 86 Q45 72 80 84 T120 80 L120 120 L0 120 Z" fill="#79854C"/>
      <rect x="32" y="64" width="8" height="32" rx="2" fill="#6B513A"/>
      <circle cx="36" cy="52" r="19" fill="#5D8065"/>
      <circle cx="24" cy="58" r="13" fill="#6F9176"/>
      <rect x="64" y="84" width="38" height="6" rx="2" fill="#8C6244"/>
      <rect x="68" y="90" width="4" height="12" fill="#5D4130"/>
      <rect x="94" y="90" width="4" height="12" fill="#5D4130"/>
    </svg>`,
  },
  airport: {
    name: '機場',
    svg: `<svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg" class="w-full h-full">
      <defs><linearGradient id="apSky" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#6B8599"/><stop offset="65%" stop-color="#C8D6DE"/><stop offset="100%" stop-color="#EFE6D8"/></linearGradient></defs>
      <rect width="120" height="120" fill="url(#apSky)"/>
      <ellipse cx="26" cy="28" rx="16" ry="7" fill="#FFFDF9" opacity="0.72"/>
      <ellipse cx="95" cy="22" rx="14" ry="6" fill="#FFFDF9" opacity="0.62"/>
      <rect x="0" y="90" width="120" height="30" fill="#6E6359"/>
      <line x1="12" y1="105" x2="34" y2="105" stroke="#FAF4EC" stroke-width="3.5" stroke-linecap="round"/>
      <line x1="49" y1="105" x2="71" y2="105" stroke="#FAF4EC" stroke-width="3.5" stroke-linecap="round"/>
      <line x1="86" y1="105" x2="108" y2="105" stroke="#FAF4EC" stroke-width="3.5" stroke-linecap="round"/>
      <g transform="rotate(-18 62 56)">
        <path d="M20 58 L84 52 C96 51 102 55 102 58 C102 61 95 64 84 64 L24 66 Z" fill="#FFFDF9" stroke="#4A382B" stroke-width="2.5" stroke-linejoin="round"/>
        <polygon points="48,55 68,28 76,28 65,54" fill="#A67C58" stroke="#4A382B" stroke-width="2" stroke-linejoin="round"/>
        <polygon points="46,65 64,84 72,84 62,64" fill="#8D6E4F" stroke="#4A382B" stroke-width="2" stroke-linejoin="round"/>
        <polygon points="20,58 14,44 24,44 32,57" fill="#A65D57" stroke="#4A382B" stroke-width="2" stroke-linejoin="round"/>
        <circle cx="80" cy="57" r="2.2" fill="#5B758A"/>
        <circle cx="71" cy="58" r="2.2" fill="#5B758A"/>
        <circle cx="62" cy="59" r="2.2" fill="#5B758A"/>
      </g>
    </svg>`,
  },
  station: {
    name: '車站',
    svg: `<svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg" class="w-full h-full">
      <defs><linearGradient id="stBg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#E5DAC8"/><stop offset="100%" stop-color="#F7F0E4"/></linearGradient></defs>
      <rect width="120" height="120" fill="url(#stBg)"/>
      <rect x="26" y="18" width="68" height="68" rx="16" fill="#5B758A" stroke="#3D2E23" stroke-width="3.5"/>
      <rect x="44" y="23" width="32" height="7" rx="3.5" fill="#E5C59E"/>
      <rect x="35" y="36" width="50" height="24" rx="6" fill="#FAF4EC"/>
      <line x1="60" y1="36" x2="60" y2="60" stroke="#5B758A" stroke-width="2.5"/>
      <circle cx="42" cy="72" r="5.5" fill="#F6D99B"/>
      <circle cx="78" cy="72" r="5.5" fill="#F6D99B"/>
      <rect x="52" y="70" width="16" height="4" rx="2" fill="#D8C7B4"/>
      <line x1="38" y1="88" x2="26" y2="108" stroke="#6B513A" stroke-width="4.5" stroke-linecap="round"/>
      <line x1="82" y1="88" x2="94" y2="108" stroke="#6B513A" stroke-width="4.5" stroke-linecap="round"/>
      <line x1="31" y1="96" x2="89" y2="96" stroke="#8C6A4E" stroke-width="3.5" stroke-linecap="round"/>
      <line x1="24" y1="105" x2="96" y2="105" stroke="#8C6A4E" stroke-width="3.5" stroke-linecap="round"/>
    </svg>`,
  },
  homestay: {
    name: '民宿',
    svg: `<svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg" class="w-full h-full">
      <defs><linearGradient id="hsSky" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#E7D4BC"/><stop offset="100%" stop-color="#FAF3E8"/></linearGradient></defs>
      <rect width="120" height="120" fill="url(#hsSky)"/>
      <circle cx="94" cy="24" r="11" fill="#F3C982" opacity="0.9"/>
      <rect x="78" y="26" width="11" height="24" rx="2" fill="#8C5649"/>
      <rect x="0" y="96" width="120" height="24" fill="#7D8C5E"/>
      <rect x="26" y="56" width="68" height="44" rx="4" fill="#FFFDF9" stroke="#6B513A" stroke-width="3"/>
      <polygon points="16,60 60,24 104,60" fill="#A65D57" stroke="#5A392C" stroke-width="3" stroke-linejoin="round"/>
      <rect x="50" y="70" width="20" height="30" rx="10" fill="#8C6244"/>
      <circle cx="65" cy="86" r="2" fill="#F6D99B"/>
      <rect x="33" y="68" width="12" height="13" rx="2.5" fill="#F6D99B" stroke="#6B513A" stroke-width="2"/>
      <rect x="75" y="68" width="12" height="13" rx="2.5" fill="#F6D99B" stroke="#6B513A" stroke-width="2"/>
      <circle cx="16" cy="88" r="10" fill="#5D8065"/>
      <circle cx="104" cy="90" r="9" fill="#5D8065"/>
    </svg>`,
  },
  lake: {
    name: '湖景',
    svg: `<svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg" class="w-full h-full">
      <defs>
        <linearGradient id="lkSky" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#B9CCD2"/><stop offset="62%" stop-color="#E6ECE8"/><stop offset="100%" stop-color="#F7EFE2"/></linearGradient>
        <linearGradient id="lkWater" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#5E879C"/><stop offset="100%" stop-color="#3C5E72"/></linearGradient>
      </defs>
      <rect width="120" height="120" fill="url(#lkSky)"/>
      <circle cx="88" cy="26" r="10" fill="#FAF0D7"/>
      <path d="M0 64 L26 42 L54 58 L84 36 L120 62 L120 70 L0 70 Z" fill="#6F8A84"/>
      <path d="M0 66 L36 48 L66 64 L96 46 L120 64 L120 72 L0 72 Z" fill="#56726D"/>
      <rect x="0" y="66" width="120" height="54" fill="url(#lkWater)"/>
      <ellipse cx="86" cy="76" rx="18" ry="2.5" fill="#F6DFB0" opacity="0.65"/>
      <line x1="62" y1="86" x2="98" y2="86" stroke="#CFE3EC" stroke-width="2" stroke-linecap="round" opacity="0.55"/>
      <line x1="72" y1="95" x2="106" y2="95" stroke="#CFE3EC" stroke-width="2" stroke-linecap="round" opacity="0.45"/>
      <polygon points="0,98 48,88 52,95 0,114" fill="#8C6547" stroke="#5A3F2B" stroke-width="2" stroke-linejoin="round"/>
      <line x1="16" y1="95" x2="20" y2="104" stroke="#5A3F2B" stroke-width="2"/>
      <line x1="30" y1="92" x2="34" y2="100" stroke="#5A3F2B" stroke-width="2"/>
      <rect x="44" y="92" width="4" height="14" fill="#5A3F2B"/>
      <rect x="24" y="99" width="4" height="15" fill="#5A3F2B"/>
      <polygon points="104,76 94,54 114,54" fill="#4C6B54"/>
      <polygon points="104,64 96,46 112,46" fill="#5D8065"/>
      <rect x="102" y="75" width="4" height="8" fill="#5A3F2B"/>
    </svg>`,
  },
  snow: {
    name: '雪景',
    svg: `<svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg" class="w-full h-full">
      <defs><linearGradient id="snSky" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#7A91A6"/><stop offset="60%" stop-color="#C9D7E2"/><stop offset="100%" stop-color="#EDF3F8"/></linearGradient></defs>
      <rect width="120" height="120" fill="url(#snSky)"/>
      <circle cx="24" cy="24" r="9" fill="#FFFDF9" opacity="0.92"/>
      <polygon points="-6,96 42,36 86,96" fill="#B6C8D6"/>
      <polygon points="42,36 58,96 86,96" fill="#F2F7FB"/>
      <polygon points="44,98 86,44 126,98" fill="#A4B8C8"/>
      <polygon points="86,44 98,98 126,98" fill="#F7FAFD"/>
      <path d="M0 88 Q38 78 74 90 T120 84 L120 120 L0 120 Z" fill="#FFFFFF"/>
      <path d="M0 100 Q45 92 86 102 T120 98 L120 120 L0 120 Z" fill="#E3ECF3"/>
      <polygon points="28,96 14,74 42,74" fill="#4C6C62"/>
      <polygon points="28,82 17,64 39,64" fill="#5D8075"/>
      <polygon points="28,64 21,72 28,70 35,72" fill="#FFFFFF"/>
      <rect x="26" y="96" width="4" height="8" fill="#6B513A"/>
      <polygon points="94,102 82,82 106,82" fill="#4C6C62"/>
      <polygon points="94,90 85,73 103,73" fill="#5D8075"/>
      <polygon points="94,73 88,80 94,78 100,80" fill="#FFFFFF"/>
      <rect x="92" y="102" width="4" height="7" fill="#6B513A"/>
      <circle cx="52" cy="22" r="2.2" fill="#FFFFFF" opacity="0.9"/>
      <circle cx="74" cy="30" r="1.8" fill="#FFFFFF" opacity="0.85"/>
      <circle cx="102" cy="22" r="2.4" fill="#FFFFFF" opacity="0.9"/>
      <circle cx="64" cy="48" r="1.6" fill="#FFFFFF" opacity="0.8"/>
      <circle cx="16" cy="52" r="2" fill="#FFFFFF" opacity="0.85"/>
      <circle cx="48" cy="70" r="1.8" fill="#FFFFFF" opacity="0.9"/>
    </svg>`,
  },
  diving: {
    name: '潛水',
    svg: `<svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg" class="w-full h-full">
      <defs><linearGradient id="dvSea" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#5B98AE"/><stop offset="55%" stop-color="#2E637D"/><stop offset="100%" stop-color="#1E445A"/></linearGradient></defs>
      <rect width="120" height="120" fill="url(#dvSea)"/>
      <polygon points="14,0 38,0 24,78 0,78" fill="#FFFDF9" opacity="0.1"/>
      <polygon points="62,0 90,0 70,84 44,84" fill="#FFFDF9" opacity="0.09"/>
      <path d="M0 100 Q40 92 78 102 T120 98 L120 120 L0 120 Z" fill="#DFC8A4"/>
      <path d="M16 104 C14 92 18 84 22 80 M18 94 C12 90 10 86 10 82 M18 92 C24 88 26 84 27 80" stroke="#C96F57" stroke-width="4" stroke-linecap="round" fill="none"/>
      <path d="M98 105 C100 94 96 86 92 82 M98 96 C104 92 108 88 108 83" stroke="#D49540" stroke-width="4" stroke-linecap="round" fill="none"/>
      <path d="M36 105 Q32 95 36 88 Q40 96 36 105 Z" fill="#5D8065"/>
      <g transform="rotate(-7 58 58)">
        <path d="M84 56 V28 Q84 20 92 20" fill="none" stroke="#D49540" stroke-width="6.5" stroke-linecap="round"/>
        <path d="M84 56 V28 Q84 20 92 20" fill="none" stroke="#4A382B" stroke-width="2" stroke-linecap="round"/>
        <path d="M84 62 Q84 74 70 74 H62" fill="none" stroke="#C25D49" stroke-width="5.5" stroke-linecap="round"/>
        <path d="M22 44 C22 36 30 34 54 34 C78 34 86 36 86 44 V56 C86 64 78 66 66 66 C60 66 58 58 54 58 C50 58 48 66 42 66 C30 66 22 64 22 56 Z" fill="#FFFDF9" stroke="#4A382B" stroke-width="3.2" stroke-linejoin="round"/>
        <path d="M27 45 C27 40 34 39 54 39 C74 39 81 40 81 45 V55 C81 60 74 61 65 61 C61 61 59 54 54 54 C49 54 47 61 43 61 C34 61 27 60 27 55 Z" fill="#9FD6E8" stroke="#4A382B" stroke-width="2"/>
        <line x1="34" y1="54" x2="43" y2="43" stroke="#FFFDF9" stroke-width="3" stroke-linecap="round" opacity="0.8"/>
        <line x1="62" y1="54" x2="71" y2="43" stroke="#FFFDF9" stroke-width="3" stroke-linecap="round" opacity="0.8"/>
      </g>
      <circle cx="96" cy="14" r="4.2" fill="#E8F6FC" opacity="0.85"/>
      <circle cx="105" cy="24" r="3" fill="#E8F6FC" opacity="0.75"/>
      <circle cx="24" cy="22" r="3.5" fill="#E8F6FC" opacity="0.7"/>
      <circle cx="18" cy="34" r="2.2" fill="#E8F6FC" opacity="0.6"/>
    </svg>`,
  },
  mall: {
    name: '百貨公司',
    svg: `<svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg" class="w-full h-full">
      <defs><linearGradient id="mlSky" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#E6DAC9"/><stop offset="100%" stop-color="#F9F2E7"/></linearGradient></defs>
      <rect width="120" height="120" fill="url(#mlSky)"/>
      <rect x="0" y="102" width="120" height="18" fill="#B8A38E"/>
      <rect x="12" y="54" width="22" height="50" rx="2" fill="#DDD0BF" stroke="#6B513A" stroke-width="2.5"/>
      <rect x="86" y="54" width="22" height="50" rx="2" fill="#DDD0BF" stroke="#6B513A" stroke-width="2.5"/>
      <rect x="26" y="28" width="68" height="76" rx="4" fill="#FFFDF9" stroke="#6B513A" stroke-width="3"/>
      <rect x="38" y="16" width="44" height="14" rx="3" fill="#A65D57" stroke="#5A392C" stroke-width="2.5"/>
      <polygon points="60,19 64,23 60,27 56,23" fill="#F6D99B"/>
      <rect x="34" y="36" width="14" height="12" rx="2" fill="#F6D99B" stroke="#6B513A" stroke-width="1.8"/>
      <rect x="53" y="36" width="14" height="12" rx="2" fill="#DCE8EE" stroke="#6B513A" stroke-width="1.8"/>
      <rect x="72" y="36" width="14" height="12" rx="2" fill="#F6D99B" stroke="#6B513A" stroke-width="1.8"/>
      <rect x="34" y="54" width="14" height="12" rx="2" fill="#DCE8EE" stroke="#6B513A" stroke-width="1.8"/>
      <rect x="53" y="54" width="14" height="12" rx="2" fill="#F6D99B" stroke="#6B513A" stroke-width="1.8"/>
      <rect x="72" y="54" width="14" height="12" rx="2" fill="#DCE8EE" stroke="#6B513A" stroke-width="1.8"/>
      <rect x="17" y="64" width="10" height="10" rx="1.5" fill="#F6D99B" stroke="#6B513A" stroke-width="1.5"/>
      <rect x="93" y="64" width="10" height="10" rx="1.5" fill="#F6D99B" stroke="#6B513A" stroke-width="1.5"/>
      <rect x="38" y="74" width="44" height="7" rx="2" fill="#A65D57"/>
      <rect x="44" y="81" width="32" height="23" rx="2" fill="#5B758A" stroke="#4A382B" stroke-width="2"/>
      <line x1="60" y1="81" x2="60" y2="104" stroke="#FFFDF9" stroke-width="2"/>
      <circle cx="18" cy="96" r="7" fill="#5D8065"/>
      <circle cx="102" cy="96" r="7" fill="#5D8065"/>
    </svg>`,
  },
  shop: {
    name: '商店',
    svg: `<svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg" class="w-full h-full">
      <defs><linearGradient id="spBg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#EFE2D0"/><stop offset="100%" stop-color="#FAF3E8"/></linearGradient></defs>
      <rect width="120" height="120" fill="url(#spBg)"/>
      <rect x="0" y="100" width="120" height="20" fill="#C4B09B"/>
      <rect x="20" y="44" width="80" height="58" rx="4" fill="#FFFDF9" stroke="#6B513A" stroke-width="3"/>
      <rect x="34" y="20" width="52" height="14" rx="4" fill="#7D5C43" stroke="#4A382B" stroke-width="2.5"/>
      <line x1="46" y1="27" x2="74" y2="27" stroke="#FAF4EC" stroke-width="3" stroke-linecap="round"/>
      <path d="M16 34 H104 L108 52 H12 Z" fill="#C25D49" stroke="#5A392C" stroke-width="2.5" stroke-linejoin="round"/>
      <polygon points="32,34 46,34 44,52 28,52" fill="#FAF4EC"/>
      <polygon points="60,34 74,34 76,52 60,52" fill="#FAF4EC"/>
      <polygon points="88,34 102,34 106,52 92,52" fill="#FAF4EC"/>
      <path d="M12 52 A8 6 0 0 0 28 52 A8 6 0 0 0 44 52 A8 6 0 0 0 60 52 A8 6 0 0 0 76 52 A8 6 0 0 0 92 52 A8 6 0 0 0 108 52" fill="#A64B38"/>
      <rect x="28" y="62" width="38" height="28" rx="3" fill="#E3EFF3" stroke="#6B513A" stroke-width="2.5"/>
      <rect x="34" y="76" width="11" height="12" rx="2" fill="#D49540"/>
      <line x1="39.5" y1="76" x2="39.5" y2="88" stroke="#FFFDF9" stroke-width="1.8"/>
      <circle cx="55" cy="82" r="5.5" fill="#5D8065"/>
      <rect x="72" y="62" width="20" height="40" rx="3" fill="#8C6244" stroke="#4A382B" stroke-width="2.5"/>
      <rect x="76" y="67" width="12" height="14" rx="2" fill="#F6D99B"/>
      <circle cx="88" cy="86" r="2" fill="#F6D99B"/>
    </svg>`,
  },
  laundry: {
    name: '洗衣店',
    svg: `<svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg" class="w-full h-full">
      <defs><linearGradient id="ldBg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#DDE7E7"/><stop offset="100%" stop-color="#F6F1E9"/></linearGradient></defs>
      <rect width="120" height="120" fill="url(#ldBg)"/>
      <rect x="30" y="10" width="14" height="16" rx="3" fill="#C25D49" stroke="#5A392C" stroke-width="2"/>
      <rect x="34" y="6" width="6" height="5" rx="1.5" fill="#F6D99B" stroke="#5A392C" stroke-width="1.5"/>
      <rect x="24" y="24" width="72" height="84" rx="10" fill="#FFFDF9" stroke="#6B513A" stroke-width="3.2"/>
      <path d="M24 42 H96" stroke="#6B513A" stroke-width="2.5"/>
      <rect x="32" y="30" width="22" height="7" rx="2.5" fill="#E6DAC9" stroke="#6B513A" stroke-width="1.6"/>
      <circle cx="67" cy="33.5" r="2.8" fill="#5D8065"/>
      <circle cx="76" cy="33.5" r="2.8" fill="#D49540"/>
      <circle cx="86" cy="33.5" r="4.2" fill="#5B758A" stroke="#4A382B" stroke-width="1.6"/>
      <circle cx="60" cy="73" r="25" fill="#C8D6DE" stroke="#6B513A" stroke-width="3"/>
      <circle cx="60" cy="73" r="18.5" fill="#3B627A"/>
      <path d="M42 74 Q51 67 60 74 T78 73 A18.5 18.5 0 0 1 42 74 Z" fill="#6AA0BA"/>
      <circle cx="52" cy="71" r="4" fill="#FFFDF9" opacity="0.9"/>
      <circle cx="62" cy="76" r="3" fill="#FFFDF9" opacity="0.85"/>
      <circle cx="69" cy="69" r="3.5" fill="#FFFDF9" opacity="0.9"/>
      <path d="M49 60 A14 14 0 0 1 64 56" fill="none" stroke="#FFFDF9" stroke-width="2.5" stroke-linecap="round" opacity="0.75"/>
      <rect x="30" y="108" width="12" height="5" rx="2" fill="#6B513A"/>
      <rect x="78" y="108" width="12" height="5" rx="2" fill="#6B513A"/>
    </svg>`,
  },
  observatory: {
    name: '觀景台',
    svg: `<svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg" class="w-full h-full">
      <defs><linearGradient id="obSky" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#C48962"/><stop offset="56%" stop-color="#E8C29B"/><stop offset="100%" stop-color="#F8E9D2"/></linearGradient></defs>
      <rect width="120" height="120" fill="url(#obSky)"/>
      <circle cx="92" cy="28" r="11" fill="#FFF4D8" opacity="0.92"/>
      <ellipse cx="26" cy="30" rx="14" ry="5" fill="#FFFDF9" opacity="0.58"/>
      <path d="M0 100 L22 86 L46 96 L74 84 L98 94 L120 82 L120 120 L0 120 Z" fill="#5A6E7B"/>
      <path d="M0 108 L30 98 L62 106 L94 96 L120 104 L120 120 L0 120 Z" fill="#435461"/>
      <line x1="60" y1="10" x2="60" y2="26" stroke="#4A382B" stroke-width="3" stroke-linecap="round"/>
      <circle cx="60" cy="10" r="2.8" fill="#C25D49"/>
      <polygon points="48,120 53,58 67,58 72,120" fill="#6B8396" stroke="#3D2E23" stroke-width="2.5" stroke-linejoin="round"/>
      <polygon points="60,58 67,58 72,120 60,120" fill="#51687A"/>
      <rect x="44" y="26" width="32" height="12" rx="5" fill="#FFFDF9" stroke="#3D2E23" stroke-width="2.5"/>
      <rect x="49" y="29" width="22" height="6" rx="2" fill="#3B5468"/>
      <rect x="28" y="38" width="64" height="18" rx="9" fill="#FFFDF9" stroke="#3D2E23" stroke-width="2.8"/>
      <rect x="34" y="43" width="52" height="8" rx="4" fill="#334B5E"/>
      <line x1="46" y1="43" x2="46" y2="51" stroke="#F6D99B" stroke-width="2"/>
      <line x1="60" y1="43" x2="60" y2="51" stroke="#F6D99B" stroke-width="2"/>
      <line x1="74" y1="43" x2="74" y2="51" stroke="#F6D99B" stroke-width="2"/>
      <polygon points="40,56 80,56 70,66 50,66" fill="#A65D57" stroke="#3D2E23" stroke-width="2.4" stroke-linejoin="round"/>
    </svg>`,
  },
};
