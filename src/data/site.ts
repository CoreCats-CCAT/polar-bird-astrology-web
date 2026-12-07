import type { Lang } from "../lib/i18n";

export type PageKey = "order" | "approach" | "writer";
export type ReportTypeKey = "natal" | "solar-return" | "new-moon";
export type SampleSubjectKey = "core" | "steve-jobs" | "leonardo-da-vinci";

type TextBlock = {
  heading: string;
  body: string[];
  link?: PageLink;
};

type PageLink = {
  href: string;
  label: string;
};

type PageCopy = {
  title: string;
  description: string;
  descriptionParagraphs?: string[];
  eyebrow?: string;
  profileImage?: {
    src: string;
    darkSrc?: string;
    alt: string;
  };
  blocks: TextBlock[];
  links?: PageLink[];
};

type NavItem = {
  href: string;
  label: string;
  badge?: string;
};

type UiCopy = {
  heroPrimary: string;
  heroSecondary: string;
  readCurrentCycle: string;
  browseSamples: string;
  openReport: string;
  reportShortcuts: Record<ReportTypeKey, { label: string; scope: string }>;
  reportHubEyebrow: string;
  reportHubTitle: string;
  reportHubDescription: string;
  reportHubDescriptionParagraphs?: string[];
  homeRouteLabel: string;
  sampleReportsEyebrow: string;
  sampleReportsTitle: string;
  sampleReportsDescription: string;
  sampleReportsDescriptionParagraphs?: string[];
  sampleSubjectTitle: string;
  readNoteLabel: string;
  orderStatusLabel: string;
  sampleReportsBackLabel: string;
  otherSamplesLabel: string;
  otherSamplesShortLabel: string;
  focusLabel: string;
  periodLabel: string;
  chartLegendTitle: string;
  tableOfContentsTitle: string;
  publicationBoundaryTitle: string;
  publicationBoundaryText: string;
  publicationBoundaryParagraphs?: string[];
  footerNotice: string;
  footerLinks: {
    sampleReports: string;
    approach: string;
    order: string;
    writer: string;
  };
};

type ChartLegendItem = {
  key: string;
  glyph: string;
  label: string;
};

type ChartLegendGroup = {
  key: string;
  items: ChartLegendItem[];
};

export type ReportTypeCopy = {
  key: ReportTypeKey;
  label: string;
  title: string;
  summary: string;
  focus: string;
  emptyLabel: string;
  edition?: { start: string; summary: string; focus?: string };
};

type SampleSubjectCopy = {
  key: SampleSubjectKey;
  label: string;
  eyebrow: string;
  title: string;
  descriptionParagraphs: string[];
  reports: ReportTypeCopy[];
};

export const repoUrl = "https://github.com/CoreCats-CCAT/polar-bird-astrology-web";
export const corePayUrl = "https://corepay.money/";
export const coreBlockchainUrl = "https://coreblockchain.net/";
export const coreCatsUrl = "https://core-cats.pages.dev/";
const coreBlockchainJa = "コアブロックチェーン";
const coreBlockchainJaWithEnglish = "コアブロックチェーン（Core Blockchain）";
const steveJobsJa = "スティーブ・ジョブズ";
const leonardoDaVinciJa = "レオナルド・ダ・ヴィンチ";

export const chartLegendGroups: Record<Lang, ChartLegendGroup[]> = {
  en: [
    {
      key: "personal-planets",
      items: [
        { key: "sun", glyph: "☉", label: "Sun" },
        { key: "moon", glyph: "☽", label: "Moon" },
        { key: "mercury", glyph: "☿", label: "Mercury" },
        { key: "venus", glyph: "♀", label: "Venus" },
        { key: "mars", glyph: "♂", label: "Mars" }
      ]
    },
    {
      key: "social-outer-planets",
      items: [
        { key: "jupiter", glyph: "♃", label: "Jupiter" },
        { key: "saturn", glyph: "♄", label: "Saturn" },
        { key: "uranus", glyph: "♅", label: "Uranus" },
        { key: "neptune", glyph: "♆", label: "Neptune" },
        { key: "pluto", glyph: "♇", label: "Pluto" }
      ]
    },
    {
      key: "points",
      items: [
        { key: "fortune", glyph: "⊗", label: "Part of Fortune" },
        { key: "north-node", glyph: "☊", label: "North Node" },
        { key: "south-node", glyph: "☋", label: "South Node" },
        { key: "chiron", glyph: "⚷", label: "Chiron" }
      ]
    },
    {
      key: "angles",
      items: [
        { key: "asc", glyph: "Asc", label: "Ascendant" },
        { key: "mc", glyph: "MC", label: "MC" },
        { key: "dsc", glyph: "Dsc", label: "Descendant" },
        { key: "ic", glyph: "IC", label: "IC" }
      ]
    }
  ],
  ja: [
    {
      key: "personal-planets",
      items: [
        { key: "sun", glyph: "☉", label: "太陽" },
        { key: "moon", glyph: "☽", label: "月" },
        { key: "mercury", glyph: "☿", label: "水星" },
        { key: "venus", glyph: "♀", label: "金星" },
        { key: "mars", glyph: "♂", label: "火星" }
      ]
    },
    {
      key: "social-outer-planets",
      items: [
        { key: "jupiter", glyph: "♃", label: "木星" },
        { key: "saturn", glyph: "♄", label: "土星" },
        { key: "uranus", glyph: "♅", label: "天王星" },
        { key: "neptune", glyph: "♆", label: "海王星" },
        { key: "pluto", glyph: "♇", label: "冥王星" }
      ]
    },
    {
      key: "points",
      items: [
        { key: "fortune", glyph: "⊗", label: "パートオブフォーチュン" },
        { key: "north-node", glyph: "☊", label: "ドラゴンヘッド" },
        { key: "south-node", glyph: "☋", label: "ドラゴンテイル" },
        { key: "chiron", glyph: "⚷", label: "キロン" }
      ]
    },
    {
      key: "angles",
      items: [
        { key: "asc", glyph: "Asc", label: "アセンダント" },
        { key: "mc", glyph: "MC", label: "MC（ミッドヘブン）" },
        { key: "dsc", glyph: "Dsc", label: "ディセンダント" },
        { key: "ic", glyph: "IC", label: "IC（イムム・コエリ）" }
      ]
    }
  ],
  de: [
    {
      key: "personal-planets",
      items: [
        { key: "sun", glyph: "☉", label: "Sonne" },
        { key: "moon", glyph: "☽", label: "Mond" },
        { key: "mercury", glyph: "☿", label: "Merkur" },
        { key: "venus", glyph: "♀", label: "Venus" },
        { key: "mars", glyph: "♂", label: "Mars" }
      ]
    },
    {
      key: "social-outer-planets",
      items: [
        { key: "jupiter", glyph: "♃", label: "Jupiter" },
        { key: "saturn", glyph: "♄", label: "Saturn" },
        { key: "uranus", glyph: "♅", label: "Uranus" },
        { key: "neptune", glyph: "♆", label: "Neptun" },
        { key: "pluto", glyph: "♇", label: "Pluto" }
      ]
    },
    {
      key: "points",
      items: [
        { key: "fortune", glyph: "⊗", label: "Glückspunkt" },
        { key: "north-node", glyph: "☊", label: "Aufsteigender Mondknoten" },
        { key: "south-node", glyph: "☋", label: "Absteigender Mondknoten" },
        { key: "chiron", glyph: "⚷", label: "Chiron" }
      ]
    },
    {
      key: "angles",
      items: [
        { key: "asc", glyph: "Asc", label: "Aszendent" },
        { key: "mc", glyph: "MC", label: "MC" },
        { key: "dsc", glyph: "Dsc", label: "Deszendent" },
        { key: "ic", glyph: "IC", label: "IC" }
      ]
    }
  ]
};

export const navItems: Record<Lang, NavItem[]> = {
  en: [
    { href: "sample-reports", label: "Samples" },
    { href: "order", label: "About ordering", badge: "Coming soon" },
    { href: "approach", label: "Approach" },
    { href: "writer", label: "Writer" }
  ],
  ja: [
    { href: "sample-reports", label: "サンプルレポート" },
    { href: "order", label: "注文について", badge: "準備中" },
    { href: "approach", label: "読み方と方針" },
    { href: "writer", label: "書き手" }
  ],
  de: [
    { href: "sample-reports", label: "Beispielreports" },
    { href: "order", label: "Bestellinfo", badge: "In Vorbereitung" },
    { href: "approach", label: "Leseweise" },
    { href: "writer", label: "Autor" }
  ]
};

export const reportTypes: Record<Lang, ReportTypeCopy[]> = {
  en: [
    {
      key: "natal",
      label: "Natal report",
      title: "Core Blockchain's\nBasic Structure",
      summary:
        "Keeping the network useful over time can mean rethinking how it is built. Core Blockchain’s natal chart shows how feedback from users can shape changes to the network’s design and operations.",
      focus: "Keeping the network useful as its design changes",
      emptyLabel: "Coming soon"
    },
    {
      key: "solar-return",
      label: "Solar return report",
      title: "Core Blockchain:\nThe Year Ahead",
      edition: {
        start: "2026-05-06",
        summary: "How much of a new specification can be made public? This year’s solar return shows how the decision depends on what has been verified in trials and what ongoing operations and support can sustain.",
        focus: "Trial results and what operations can sustain"
      },
      summary:
        "Core Blockchain’s solar return shows which questions about technology and operations are likely to come into focus over the year and what can help collaboration work.",
      focus: "Technology, operations and collaboration",
      emptyLabel: "Coming soon"
    },
    {
      key: "new-moon",
      label: "New moon cycle report",
      title: "Core Blockchain's\nNew Moon Cycle",
      edition: {
        start: "2026-12-09",
        summary: "From December’s new moon to the next, practical examples of how to use Core Blockchain can spark collaboration. The report follows how questions and trial results can clarify what work is needed.",
        focus: "What people can try together and what it takes"
      },
      summary:
        "Follow the phases of the Moon to see what is likely to change for Core Blockchain and what may carry over into the next cycle.",
      focus: "What comes into focus during this cycle",
      emptyLabel: "Coming soon"
    }
  ],
  ja: [
    {
      key: "natal",
      label: "出生図レポート",
      title: `${coreBlockchainJa}の\n基本構造`,
      summary:
        `長く使える仕組みを保つために、作り方を見直す。${coreBlockchainJa}の出生図から、利用者の声が設計や運用の変更につながるときに表れる持ち味を読みます。`,
      focus: "長く使える仕組みと設計の見直し",
      emptyLabel: "準備中"
    },
    {
      key: "solar-return",
      label: "太陽回帰レポート",
      title: `${coreBlockchainJa}の\n一年のテーマ`,
      edition: {
        start: "2026-05-06",
        summary: "新しい仕様をどこまで公に示せるのでしょうか。この一年の太陽回帰図から、試行で確かめた機能と、運用や支援を続けられる条件が、その判断にどう関わるかを読みます。",
        focus: "試行の結果と、続けられる運用"
      },
      summary:
        `技術や運用のどこに焦点が当たり、どんな条件が協働を支えるかを、${coreBlockchainJa}の太陽回帰図から読みます。`,
      focus: "技術・運用・協働の一年",
      emptyLabel: "準備中"
    },
    {
      key: "new-moon",
      label: "新月サイクルレポート",
      title: `${coreBlockchainJa}の\n新月サイクル`,
      edition: {
        start: "2026-12-09",
        summary: "12月の新月から次の新月まで、使い方の実例が協力のきっかけになりそうです。質問や試した結果を通じて、どんな作業が必要かが見えてくる流れを読みます。",
        focus: "一緒に試せることと、必要な作業"
      },
      summary:
        `新月から次の新月まで、${coreBlockchainJa}でどんな変化が起こりやすく、何が次の周期に引き継がれるかを月の満ち欠けに沿って読みます。`,
      focus: "この周期に動きやすいこと",
      emptyLabel: "準備中"
    }
  ],
  de: [
    {
      key: "natal",
      label: "Radix-Report",
      title: "Core Blockchain:\nGrundstruktur",
      summary:
        "Damit das Netzwerk auf Dauer nutzbar bleibt, kann es nötig sein, seine Bauweise zu überdenken. Die Radix zeigt, wie Rückmeldungen von Nutzern Änderungen am technischen Aufbau und am Betrieb von Core Blockchain anstoßen können.",
      focus: "Dauerhafte Nutzung und Änderungen am Aufbau",
      emptyLabel: "In Vorbereitung"
    },
    {
      key: "solar-return",
      label: "Solar-Return-Report",
      title: "Core Blockchain:\nDas Jahresthema",
      edition: {
        start: "2026-05-06",
        summary: "Wie viel von einer neuen Spezifikation lässt sich öffentlich vorstellen? Der Solar Return dieses Jahres zeigt, wie die Entscheidung davon abhängt, welche Funktionen sich im Versuch bewährt haben und wie sich Betrieb und Unterstützung auf Dauer sicherstellen lassen.",
        focus: "Ergebnisse der Versuche und laufender Betrieb"
      },
      summary:
        "Der Solar Return zeigt, welche Fragen rund um Technik und Betrieb für Core Blockchain im Lauf des Jahres in den Vordergrund rücken und was die Zusammenarbeit erleichtert.",
      focus: "Technik, Betrieb und Zusammenarbeit",
      emptyLabel: "In Vorbereitung"
    },
    {
      key: "new-moon",
      label: "Neumondzyklus-Report",
      title: "Core Blockchain:\nNeumondzyklus",
      edition: {
        start: "2026-12-09",
        summary: "Vom Neumond im Dezember bis zum nächsten Neumond können konkrete Anwendungsbeispiele den Anstoß zur Zusammenarbeit geben. Der Report zeigt, wie Fragen und die Ergebnisse erster Versuche klären können, welche Arbeit dafür nötig ist.",
        focus: "Was sich gemeinsam erproben lässt und was dafür nötig ist"
      },
      summary:
        "Entlang der Mondphasen zeigt der Report, was sich für Core Blockchain voraussichtlich verändert und welche Themen in den nächsten Zyklus hineinreichen können.",
      focus: "Was in diesem Zyklus in den Vordergrund rückt",
      emptyLabel: "In Vorbereitung"
    }
  ]
};

const steveJobsReportTypes: Record<Lang, ReportTypeCopy[]> = {
  en: [
    {
      key: "natal",
      label: "Natal report",
      title: "Steve Jobs:\nBasic Structure",
      summary:
        "The natal report reads enduring structure, response rhythm, and the foundations of vision and choice.",
      focus: "Basic structure, response rhythm, choice",
      emptyLabel: "Coming soon"
    },
    {
      key: "solar-return",
      label: "Solar return report",
      title: "Steve Jobs:\nSolar Return",
      edition: {
        start: "2006-02-24",
        summary: "This solar return reading speaks directly to Jobs about the year beginning in February 2006. Which ideas are worth committing time and staff to, and what can he and his collaborators promise to deliver?",
        focus: "Choosing projects and working with collaborators"
      },
      summary:
        "The solar return chart highlights the year’s themes and the situations most likely to bring out Jobs’s strengths.",
      focus: "Themes and priorities for the year",
      emptyLabel: "Coming soon"
    },
    {
      key: "new-moon",
      label: "New moon cycle report",
      title: "Steve Jobs:\nNew Moon Cycle",
      edition: {
        start: "2006-12-20",
        summary: "From the December 2006 new moon to the next, the chart highlights what Jobs can demonstrate himself and what work he can sustain. Can the steps be repeated, and do the results help users?"
      },
      summary:
        "This reading follows the lunar phases, looking at emerging themes and what to watch for when making everyday decisions.",
      focus: "Themes, choices and lunar phases",
      emptyLabel: "Coming soon"
    }
  ],
  ja: [
    {
      key: "natal",
      label: "出生図レポート",
      title: `${steveJobsJa}の\n基本構造`,
      summary:
        `${steveJobsJa}の出生図から、長く続く基本構造、反応のリズム、ビジョンや選択の土台を読みます。`,
      focus: "基本構造、反応のリズム、選択の土台",
      emptyLabel: "準備中"
    },
    {
      key: "solar-return",
      label: "太陽回帰レポート",
      title: `${steveJobsJa}の\n太陽回帰`,
      edition: {
        start: "2006-02-24",
        summary: "2006年2月からの一年を、当時のジョブズ本人に語りかける形で読みます。太陽回帰図から、どの案に時間と人手を注ぐか、協力者とともにどこまでの成果を約束できるかを考えます。",
        focus: "企画の選び方と協力者との仕事"
      },
      summary:
        "太陽回帰図から、一年の舞台、表に出やすいテーマ、既存の性質の使われ方を読みます。",
      focus: "年間テーマ、表に出る舞台、焦点",
      emptyLabel: "準備中"
    },
    {
      key: "new-moon",
      label: "新月サイクルレポート",
      title: `${steveJobsJa}の\n新月サイクル`,
      edition: {
        start: "2006-12-20",
        summary: "2006年12月の新月から次の新月まで。新月図から、ジョブズが自分で何を示し、どの仕事を続けられるかを読みます。手順を繰り返せるか、結果が使う人の役に立つかが判断の手掛かりです。"
      },
      summary:
        "新月サイクルから、そのサイクルで動きやすいテーマ、日々の選択、観察点を読みます。",
      focus: "サイクルのテーマ、選択、観察点",
      emptyLabel: "準備中"
    }
  ],
  de: [
    {
      key: "natal",
      label: "Radix-Report",
      title: "Steve Jobs:\nGrundstruktur",
      summary:
        "Die Radix zeigt, was Steve Jobs auf Dauer prägte, wie er auf Neues reagierte und was seinen Ideen und Entscheidungen zugrunde lag.",
      focus: "Grundstruktur, Reaktionsrhythmus, Entscheidung",
      emptyLabel: "In Vorbereitung"
    },
    {
      key: "solar-return",
      label: "Solar-Return-Report",
      title: "Steve Jobs:\nSolar Return",
      edition: {
        start: "2006-02-24",
        summary: "Der Report deutet das Solarhoroskop für das Jahr ab Februar 2006 und spricht Jobs direkt an. Welche Ideen sind es wert, dass er Zeit investiert und andere um ihre Mitarbeit bittet? Was können sie gemeinsam verbindlich zusagen?",
        focus: "Projektwahl und Zusammenarbeit"
      },
      summary:
        "Der Solar-Return-Report deutet den Jahresrahmen, sichtbare Themen und die Art, wie vorhandene Qualitäten Form annehmen.",
      focus: "Jahresthema, sichtbarer Rahmen, Schwerpunkt",
      emptyLabel: "In Vorbereitung"
    },
    {
      key: "new-moon",
      label: "Neumondzyklus-Report",
      title: "Steve Jobs:\nNeumondzyklus",
      edition: {
        start: "2006-12-20",
        summary: "Vom Neumond im Dezember 2006 bis zum nächsten Neumond lenkt das Horoskop Jobs’ Blick darauf, was er selbst vorführen kann. Welche Arbeit kann er fortsetzen? Dafür prüft er, ob sich die Schritte wiederholen lassen und das Ergebnis den Menschen nützt, die es verwenden."
      },
      summary:
        "Der Report zum Neumondzyklus zeigt aktive Themen, tägliche Entscheidungen und Beobachtungspunkte innerhalb des Zyklus.",
      focus: "Zyklusthema, Entscheidungen, Beobachtungspunkte",
      emptyLabel: "In Vorbereitung"
    }
  ]
};

const leonardoDaVinciReportTypes: Record<Lang, ReportTypeCopy[]> = {
  en: [
    {
      key: "natal",
      label: "Natal report",
      title: "Leonardo da Vinci:\nBasic Structure",
      summary:
        "The natal report reads enduring structure, response rhythm, and the foundations of perception and craft.",
      focus: "Basic structure, perception, craft",
      emptyLabel: "Coming soon"
    },
    {
      key: "solar-return",
      label: "Solar return report",
      title: "Leonardo da Vinci:\nSolar Return",
      edition: {
        start: "1502-04-24",
        summary: "This solar return reading speaks directly to Leonardo about the year beginning in April 1502. How can drawings and prototypes help him and his collaborators decide who does what and what to commit to?",
        focus: "Observation, prototypes and work with patrons"
      },
      summary:
        "The solar return chart highlights the year’s themes and the situations most likely to bring out Leonardo’s strengths.",
      focus: "Themes and priorities for the year",
      emptyLabel: "Coming soon"
    },
    {
      key: "new-moon",
      label: "New moon cycle report",
      title: "Leonardo da Vinci:\nNew Moon Cycle",
      edition: {
        start: "1502-08-12",
        summary: "From the August 1502 new moon to the next, the chart highlights how Leonardo can show others what his observations support. What should he test next, and what work can he take on?"
      },
      summary:
        "This reading follows the lunar phases, looking at emerging themes and what to watch for when making everyday decisions.",
      focus: "Themes, choices and lunar phases",
      emptyLabel: "Coming soon"
    }
  ],
  ja: [
    {
      key: "natal",
      label: "出生図レポート",
      title: `${leonardoDaVinciJa}の\n基本構造`,
      summary:
        `${leonardoDaVinciJa}の出生図から、長く続く基本構造、反応のリズム、知覚や制作の土台を読みます。`,
      focus: "基本構造、知覚、制作の土台",
      emptyLabel: "準備中"
    },
    {
      key: "solar-return",
      label: "太陽回帰レポート",
      title: `${leonardoDaVinciJa}の\n太陽回帰`,
      edition: {
        start: "1502-04-24",
        summary: "1502年4月からの一年を、当時のダ・ヴィンチ本人に語りかける形で読みます。太陽回帰図から、図面や試作で案をどう練り、相手と仕事の分担や約束をどう決めるかを考えます。",
        focus: "観察、試作、依頼主との仕事"
      },
      summary:
        "太陽回帰図から、一年の舞台、表に出やすいテーマ、既存の性質の使われ方を読みます。",
      focus: "年間テーマ、表に出る舞台、焦点",
      emptyLabel: "準備中"
    },
    {
      key: "new-moon",
      label: "新月サイクルレポート",
      title: `${leonardoDaVinciJa}の\n新月サイクル`,
      edition: {
        start: "1502-08-12",
        summary: "1502年8月の新月から次の新月まで。新月図から、ダ・ヴィンチが観察で確かめたことをどう示し、次に何を試し、どの仕事を引き受けるかを読みます。"
      },
      summary:
        "新月サイクルから、そのサイクルで動きやすいテーマ、日々の選択、観察点を読みます。",
      focus: "サイクルのテーマ、選択、観察点",
      emptyLabel: "準備中"
    }
  ],
  de: [
    {
      key: "natal",
      label: "Radix-Report",
      title: "Leonardo da Vinci:\nGrundstruktur",
      summary:
        "Die Radix zeigt, was Leonardo auf Dauer prägte, wie er auf seine Umgebung reagierte und worauf seine Beobachtungsgabe und sein handwerkliches Können beruhten.",
      focus: "Grundstruktur, Wahrnehmung, Handwerk",
      emptyLabel: "In Vorbereitung"
    },
    {
      key: "solar-return",
      label: "Solar-Return-Report",
      title: "Leonardo da Vinci:\nSolar Return",
      edition: {
        start: "1502-04-24",
        summary: "Der Report deutet Leonardos Solarhoroskop für das Jahr ab April 1502 und spricht ihn direkt an. Wie kann er seine Ideen mit Zeichnungen und ersten Modellen weiterentwickeln? Wie kann er sich die Arbeit mit anderen aufteilen und klären, was er zusagen kann?",
        focus: "Beobachtungen, erste Modelle und die Arbeit mit Auftraggebern"
      },
      summary:
        "Der Solar-Return-Report deutet den Jahresrahmen, sichtbare Themen und die Art, wie vorhandene Qualitäten Form annehmen.",
      focus: "Jahresthema, sichtbarer Rahmen, Schwerpunkt",
      emptyLabel: "In Vorbereitung"
    },
    {
      key: "new-moon",
      label: "Neumondzyklus-Report",
      title: "Leonardo da Vinci:\nNeumondzyklus",
      edition: {
        start: "1502-08-12",
        summary: "Vom Neumond im August 1502 bis zum nächsten Neumond zeigt das Horoskop, wie Leonardo anderen vermitteln kann, was seine Beobachtungen belegen. Was soll er als Nächstes ausprobieren und welche Aufgabe kann er übernehmen?"
      },
      summary:
        "Der Report zum Neumondzyklus zeigt aktive Themen, tägliche Entscheidungen und Beobachtungspunkte innerhalb des Zyklus.",
      focus: "Zyklusthema, Entscheidungen, Beobachtungspunkte",
      emptyLabel: "In Vorbereitung"
    }
  ]
};

export const sampleSubjects: Record<Lang, SampleSubjectCopy[]> = {
  en: [
    {
      key: "core",
      label: "Core Blockchain",
      eyebrow: "Business and community sample",
      title: "Core Blockchain",
      descriptionParagraphs: [
        "These astrology reports are written for Core Blockchain itself.",
        "The natal chart explores enduring traits of the network. The solar return looks at the year’s focus in technology and operations, and the new moon report follows the changes most likely to take shape before the next new moon."
      ],
      reports: reportTypes.en
    },
    {
      key: "steve-jobs",
      label: "Steve Jobs",
      eyebrow: "Public figure sample",
      title: "Steve Jobs",
      descriptionParagraphs: [
        "In his natal chart, we explore what Jobs valued when developing products and how he made decisions.",
        "The solar return and new moon reports take a closer look at his work in 2006 and 2007."
      ],
      reports: steveJobsReportTypes.en
    },
    {
      key: "leonardo-da-vinci",
      label: "Leonardo da Vinci",
      eyebrow: "Public figure sample",
      title: "Leonardo da Vinci",
      descriptionParagraphs: [
        "In Leonardo’s natal chart, we explore how his powers of observation shaped his creative work.",
        "The solar return and new moon reports take a closer look at his work in 1502 and 1503."
      ],
      reports: leonardoDaVinciReportTypes.en
    }
  ],
  ja: [
    {
      key: "core",
      label: coreBlockchainJa,
      eyebrow: "事業・コミュニティのサンプル",
      title: coreBlockchainJa,
      descriptionParagraphs: [
        `${coreBlockchainJa}自身に宛てた占星術の鑑定です。`,
        "出生図ではネットワークに長く表れる性質を、太陽回帰では一年の技術や運用の焦点を読みます。新月サイクルでは、次の新月までにどんな変化が起こりやすいかをたどります。"
      ],
      reports: reportTypes.ja
    },
    {
      key: "steve-jobs",
      label: steveJobsJa,
      eyebrow: "人物のサンプル",
      title: steveJobsJa,
      descriptionParagraphs: [
        "ジョブズの出生図から、ものづくりで何を大切にし、どう決断する人だったかを読みます。",
        "2006年から2007年の仕事に光を当てる太陽回帰と新月のレポートも読めます。"
      ],
      reports: steveJobsReportTypes.ja
    },
    {
      key: "leonardo-da-vinci",
      label: leonardoDaVinciJa,
      eyebrow: "人物のサンプル",
      title: leonardoDaVinciJa,
      descriptionParagraphs: [
        "ダ・ヴィンチの出生図から、観察したことを制作に生かす彼の持ち味を読みます。",
        "1502年から1503年の仕事に光を当てる太陽回帰と新月のレポートも読めます。"
      ],
      reports: leonardoDaVinciReportTypes.ja
    }
  ],
  de: [
    {
      key: "core",
      label: "Core Blockchain",
      eyebrow: "Beispiel für Unternehmen und Community",
      title: "Core Blockchain",
      descriptionParagraphs: [
        "Die astrologischen Reports richten sich an Core Blockchain selbst.",
        "Die Radix beleuchtet die dauerhaften Eigenschaften des Netzwerks. Der Solar Return zeigt, welche Fragen zu Technik und Betrieb das Jahr prägen. Der Neumondzyklus zeigt, welche Veränderungen bis zum nächsten Neumond naheliegen."
      ],
      reports: reportTypes.de
    },
    {
      key: "steve-jobs",
      label: "Steve Jobs",
      eyebrow: "Beispiel einer Person",
      title: "Steve Jobs",
      descriptionParagraphs: [
        "Steve Jobs’ Geburtshoroskop gibt Aufschluss darüber, was ihm bei der Entwicklung von Produkten wichtig war und wie er Entscheidungen traf.",
        "Die Reports zum Solar Return und zum Neumondzyklus beleuchten seine Arbeit in den Jahren 2006 und 2007."
      ],
      reports: steveJobsReportTypes.de
    },
    {
      key: "leonardo-da-vinci",
      label: "Leonardo da Vinci",
      eyebrow: "Beispiel einer Person",
      title: "Leonardo da Vinci",
      descriptionParagraphs: [
        "Leonardo da Vincis Geburtshoroskop zeigt, wie er seine Beobachtungen in sein Schaffen einfließen ließ.",
        "Die Reports zum Solar Return und zum Neumondzyklus beleuchten seine Arbeit in den Jahren 1502 und 1503."
      ],
      reports: leonardoDaVinciReportTypes.de
    }
  ]
};

export const uiCopy: Record<Lang, UiCopy> = {
  en: {
    heroPrimary: "Read sample reports",
    heroSecondary: "About ordering",
    readCurrentCycle: "Read this new moon cycle",
    browseSamples: "Browse samples",
    openReport: "Open a report",
    reportShortcuts: {
      natal: { label: "Natal chart", scope: "Foundations" },
      "solar-return": { label: "Solar return", scope: "One year" },
      "new-moon": { label: "New moon", scope: "One cycle" }
    },
    reportHubEyebrow: "Currently published",
    reportHubTitle: "Three Views on Core Blockchain",
    reportHubDescription:
      "The natal report reads Core Blockchain's basic structure. The solar return reads the annual stage for 2026. The new moon cycle report reads the currently published cycle. Polar Bird Astrology publishes the set as an example of reading a business or community.",
    reportHubDescriptionParagraphs: [
      "The natal report reads Core Blockchain's basic structure. The solar return reads the annual stage for 2026. The new moon cycle report reads the currently published cycle.",
      "Polar Bird Astrology publishes the set as an example of reading a business or community."
    ],
    homeRouteLabel: "Reports, ordering and reading methods",
    sampleReportsEyebrow: "Published samples",
    sampleReportsTitle: "Sample Reports",
    sampleReportsDescription:
      "The sample subjects are Core Blockchain, Steve Jobs, and Leonardo da Vinci. Choose a subject to see which natal chart, solar return, and new moon cycle reports are available to read.",
    sampleReportsDescriptionParagraphs: [
      "The sample subjects are Core Blockchain, Steve Jobs, and Leonardo da Vinci.",
      "Choose a subject to see which natal chart, solar return, and new moon cycle reports are available to read."
    ],
    sampleSubjectTitle: "Choose a Sample Subject",
    readNoteLabel: "Read",
    orderStatusLabel: "About ordering a report",
    sampleReportsBackLabel: "Browse all sample reports",
    otherSamplesLabel: "Other sample reports",
    otherSamplesShortLabel: "Other samples",
    focusLabel: "Focus",
    periodLabel: "Period",
    chartLegendTitle: "Legend",
    tableOfContentsTitle: "Contents",
    publicationBoundaryTitle: "What this report covers",
    publicationBoundaryText:
      "This report explores themes in the astrological chart. For details on the features and availability of a product or service, check the provider’s published information. Prices and investment decisions fall outside the scope of this report.",
    publicationBoundaryParagraphs: [
      "This report explores themes in the astrological chart.",
      "For details on the features and availability of a product or service, check the provider’s published information. Prices and investment decisions fall outside the scope of this report."
    ],
    footerNotice:
      "Polar Bird Astrology publishes astrology reports that read natal charts, solar returns, and new moon cycles.",
    footerLinks: {
      sampleReports: "Sample Reports",
      approach: "How we read",
      order: "About ordering",
      writer: "Writer"
    }
  },
  ja: {
    heroPrimary: "サンプルレポートを読む",
    heroSecondary: "注文について",
    readCurrentCycle: "今期の新月を読む",
    browseSamples: "サンプル一覧を見る",
    openReport: "レポートを開く",
    reportShortcuts: {
      natal: { label: "出生図", scope: "基本構造" },
      "solar-return": { label: "太陽回帰", scope: "1年" },
      "new-moon": { label: "新月", scope: "約1か月" }
    },
    reportHubEyebrow: "現在公開中",
    reportHubTitle: `${coreBlockchainJa}を読み解く三つの視点`,
    reportHubDescription:
      `出生図は${coreBlockchainJa}の基本構造、太陽回帰は2026年の舞台、新月サイクルは公開中のサイクルを読みます。事業やコミュニティを読むレポート例として公開しています。`,
    reportHubDescriptionParagraphs: [
      `出生図は${coreBlockchainJa}の基本構造、太陽回帰は2026年の舞台、新月サイクルは公開中のサイクルを読みます。`,
      "事業やコミュニティを読むレポート例として公開しています。"
    ],
    homeRouteLabel: "主な導線",
    sampleReportsEyebrow: "公開サンプル",
    sampleReportsTitle: "サンプルレポート",
    sampleReportsDescription:
      `${coreBlockchainJaWithEnglish}、${steveJobsJa}、${leonardoDaVinciJa}をサンプル対象にしています。対象を選ぶと、出生図、太陽回帰、新月サイクルのうち公開中のレポートを確認できます。`,
    sampleReportsDescriptionParagraphs: [
      `${coreBlockchainJaWithEnglish}、${steveJobsJa}、${leonardoDaVinciJa}をサンプル対象にしています。`,
      "対象を選ぶと、出生図、太陽回帰、新月サイクルのうち公開中のレポートを確認できます。"
    ],
    sampleSubjectTitle: "サンプル対象を選ぶ",
    readNoteLabel: "読む",
    orderStatusLabel: "レポート注文の案内",
    sampleReportsBackLabel: "サンプル一覧へ",
    otherSamplesLabel: "他のサンプルレポート",
    otherSamplesShortLabel: "他のサンプル",
    focusLabel: "焦点",
    periodLabel: "対象期間",
    chartLegendTitle: "凡例",
    tableOfContentsTitle: "目次",
    publicationBoundaryTitle: "レポートで扱う範囲",
    publicationBoundaryText:
      "レポート本文では、占星術で読めるテーマを扱います。製品やサービスの仕様・提供状況は、提供元の公開情報をご確認ください。価格や投資判断は、このレポートの対象外です。",
    publicationBoundaryParagraphs: [
      "レポート本文では、占星術で読めるテーマを扱います。",
      "製品やサービスの仕様・提供状況は、提供元の公開情報をご確認ください。価格や投資判断は、このレポートの対象外です。"
    ],
    footerNotice:
      "Polar Bird Astrologyは、出生図・太陽回帰・新月サイクルを読む占星術レポートを公開しています。",
    footerLinks: {
      sampleReports: "サンプルレポート",
      approach: "読み方と方針",
      order: "注文について",
      writer: "書き手"
    }
  },
  de: {
    heroPrimary: "Beispielreports lesen",
    heroSecondary: "Informationen zur Bestellung",
    readCurrentCycle: "Zum aktuellen Neumond",
    browseSamples: "Alle Beispiele",
    openReport: "Report öffnen",
    reportShortcuts: {
      natal: { label: "Radix", scope: "Grundstruktur" },
      "solar-return": { label: "Solar Return", scope: "Ein Jahr" },
      "new-moon": { label: "Neumond", scope: "Etwa ein Monat" }
    },
    reportHubEyebrow: "Derzeit veröffentlicht",
    reportHubTitle: "Drei Blickwinkel auf Core Blockchain",
    reportHubDescription:
      "Der Radix-Report beschreibt die Grundstruktur von Core Blockchain. Der Solar-Return-Report deutet den Jahresrahmen 2026. Der Report zum Neumondzyklus deutet den aktuell veröffentlichten Zyklus. Dieses Set zeigt, wie Polar Bird Astrology ein Unternehmen oder eine Community astrologisch deutet.",
    reportHubDescriptionParagraphs: [
      "Der Radix-Report beschreibt die Grundstruktur von Core Blockchain. Der Solar-Return-Report deutet den Jahresrahmen 2026. Der Report zum Neumondzyklus deutet den aktuell veröffentlichten Zyklus.",
      "Dieses Set zeigt, wie Polar Bird Astrology ein Unternehmen oder eine Community astrologisch deutet."
    ],
    homeRouteLabel: "Hauptwege",
    sampleReportsEyebrow: "Veröffentlichte Beispiele",
    sampleReportsTitle: "Beispielreports",
    sampleReportsDescription:
      "Core Blockchain, Steve Jobs und Leonardo da Vinci stehen als Beispielthemen zur Auswahl. Bei jedem Thema steht, welche Reports zu Radix, Solar Return und Neumondzyklus bereits veröffentlicht sind.",
    sampleReportsDescriptionParagraphs: [
      "Core Blockchain, Steve Jobs und Leonardo da Vinci stehen als Beispielthemen zur Auswahl.",
      "Bei jedem Thema steht, welche Reports zu Radix, Solar Return und Neumondzyklus bereits veröffentlicht sind."
    ],
    sampleSubjectTitle: "Beispielthema wählen",
    readNoteLabel: "Lesen",
    orderStatusLabel: "Informationen zur Reportbestellung",
    sampleReportsBackLabel: "Zur Übersicht der Beispielreports",
    otherSamplesLabel: "Weitere Beispielreports",
    otherSamplesShortLabel: "Weitere Beispiele",
    focusLabel: "Fokus",
    periodLabel: "Zeitraum",
    chartLegendTitle: "Legende",
    tableOfContentsTitle: "Inhalt",
    publicationBoundaryTitle: "Was der Report behandelt",
    publicationBoundaryText:
      "Der Report behandelt Themen, die sich astrologisch deuten lassen. Angaben zu Funktionen und Verfügbarkeit von Produkten und Dienstleistungen finden Sie beim jeweiligen Anbieter. Preise und Anlageentscheidungen sind nicht Gegenstand dieses Reports.",
    publicationBoundaryParagraphs: [
      "Der Report behandelt Themen, die sich astrologisch deuten lassen.",
      "Angaben zu Funktionen und Verfügbarkeit von Produkten und Dienstleistungen finden Sie beim jeweiligen Anbieter. Preise und Anlageentscheidungen sind nicht Gegenstand dieses Reports."
    ],
    footerNotice:
      "Polar Bird Astrology veröffentlicht astrologische Reports auf Basis von Radix, Solar Return und Neumondzyklus.",
    footerLinks: {
      sampleReports: "Beispielreports",
      approach: "Leseweise",
      order: "Informationen zur Bestellung",
      writer: "Autor"
    }
  }
};

export const homeCopy: Record<Lang, PageCopy> = {
  en: {
    title: "Polar Bird Astrology",
    eyebrow: "Astrology reports that read charts for timing and choice",
    description:
      "Polar Bird Astrology reads natal charts, solar returns, and new moon cycles, then turns the patterns it finds into language for self-understanding, daily choices, and action planning.",
    descriptionParagraphs: [
      "Polar Bird Astrology reads natal charts, solar returns, and new moon cycles, then turns the patterns it finds into language for self-understanding, daily choices, and action planning."
    ],
    blocks: [
      {
        heading: "Sample reports",
        body: [
          "Explore astrological readings of Core Blockchain, Steve Jobs and Leonardo da Vinci."
        ],
        link: { href: "sample-reports", label: "Browse sample reports" }
      },
      {
        heading: "Ordering reports with CorePay",
        body: [
          "We’re preparing a way to order reports across borders and pay easily with CorePay.",
          "We plan to accept a range of tokens as support expands on Core Blockchain."
        ],
        link: { href: "order", label: "About ordering" }
      },
      {
        heading: "How we read",
        body: [
          "See how Polar Bird Astrology reads natal charts, solar returns, and new moon cycles."
        ],
        link: { href: "approach", label: "See how we read" }
      }
    ]
  },
  ja: {
    title: "Polar Bird Astrology",
    eyebrow: "星まわりを読む占星術レポート",
    description:
      "出生図、太陽回帰、新月サイクルから星まわりを読み、自己理解、日々の選択、行動計画に使える言葉へ落とし込みます。",
    descriptionParagraphs: [
      "出生図、太陽回帰、新月サイクルから星まわりを読み、自己理解、日々の選択、行動計画に使える言葉へ落とし込みます。"
    ],
    blocks: [
      {
        heading: "サンプルレポート",
        body: [
          `${coreBlockchainJaWithEnglish}、${steveJobsJa}、${leonardoDaVinciJa}の星まわりを読んだレポートを公開しています。`
        ],
        link: { href: "sample-reports", label: "サンプル一覧を見る" }
      },
      {
        heading: "CorePayでのレポート注文",
        body: [
          "国境を越えてレポートを注文し、CorePayで手軽に支払えるよう準備しています。",
          `${coreBlockchainJa}の対応に合わせてさまざまなトークンで支払えるようになる予定です。`
        ],
        link: { href: "order", label: "注文について" }
      },
      {
        heading: "読み方と方針",
        body: [
          "出生図、太陽回帰、新月サイクルをどのように読むかをまとめています。"
        ],
        link: { href: "approach", label: "読み方を見る" }
      }
    ]
  },
  de: {
    title: "Polar Bird Astrology",
    eyebrow: "Astrologische Reports",
    description:
      "Polar Bird Astrology deutet Geburtshoroskope, Solarhoroskope und Neumondzyklen. Die Reports helfen Ihnen, sich selbst besser zu verstehen, im Alltag Entscheidungen zu treffen und Ihre nächsten Schritte zu planen.",
    descriptionParagraphs: [
      "Polar Bird Astrology deutet Geburtshoroskope, Solarhoroskope und Neumondzyklen. Die Reports helfen Ihnen, sich selbst besser zu verstehen, im Alltag Entscheidungen zu treffen und Ihre nächsten Schritte zu planen."
    ],
    blocks: [
      {
        heading: "Beispielreports",
        body: [
          "In unseren Beispielreports deuten wir die Horoskope von Core Blockchain, Steve Jobs und Leonardo da Vinci."
        ],
        link: { href: "sample-reports", label: "Zur Übersicht der Beispielreports" }
      },
      {
        heading: "Bestellung und Zahlung mit CorePay",
        body: [
          "Wir arbeiten daran, dass Sie Reports über Ländergrenzen hinweg bestellen und bequem mit CorePay bezahlen können.",
          "Für die Zahlung sind verschiedene Token vorgesehen, sofern Core Blockchain sie unterstützt."
        ],
        link: { href: "order", label: "Informationen zur Bestellung" }
      },
      {
        heading: "Leseweise und Grundsätze",
        body: [
          "Hier steht, wie Polar Bird Astrology Radix, Solar Return und Neumondzyklen liest."
        ],
        link: { href: "approach", label: "Leseweise ansehen" }
      }
    ]
  }
};

export const reportTypeGuideCopy: Record<Lang, TextBlock> = {
  en: {
    heading: "Report types",
    body: [
      "A natal chart reveals enduring qualities. A solar return highlights the themes of a single year. A new moon report follows the roughly month-long cycle from one new moon to the next.",
      "Read a report to understand yourself better or give one to someone you care about. A reading can also offer a fresh perspective on what’s happening in a business or community."
    ],
    link: { href: "approach", label: "See how we read" }
  },
  ja: {
    heading: "レポートの種類",
    body: [
      "出生図からは長く続く持ち味を、太陽回帰からは一年のテーマを読みます。新月のレポートでは、次の新月までの約1か月の流れをたどります。",
      "自分を知るために読むのはもちろん、大切な人への贈りものにもできます。事業やコミュニティの動きを観察するための読み物としてもお楽しみいただけます。"
    ],
    link: { href: "approach", label: "読み方と方針を見る" }
  },
  de: {
    heading: "Reportarten",
    body: [
      "Das Geburtshoroskop zeigt, welche Eigenschaften von Dauer sind. Das Solarhoroskop beleuchtet die Themen eines Jahres. Der Neumondreport folgt dem Lauf der Mondphasen über rund einen Monat bis zum nächsten Neumond.",
      "Sie können einen Report lesen, um sich selbst besser kennenzulernen, oder ihn einem Menschen schenken, der Ihnen nahesteht. Die Reports bieten auch einen astrologischen Blick darauf, wie sich ein Unternehmen oder eine Community entwickelt."
    ],
    link: { href: "approach", label: "Leseweise ansehen" }
  }
};

export const paytoOrderPage: Record<Lang, PageCopy> = {
  en: {
    title: "Paying with PayTo",
    eyebrow: "Preparing to take orders",
    description:
      "Once ordering opens, we plan to provide a PayTo payment link or QR code for each order.",
    blocks: [],
    links: [{ href: "sample-reports", label: "Read sample reports" }]
  },
  ja: {
    title: "PayToでのお支払いについて",
    eyebrow: "注文受付は準備中です",
    description:
      "受付開始後は、ご注文ごとにPayToの支払い用リンクまたはQRコードをご案内する予定です。",
    blocks: [],
    links: [{ href: "sample-reports", label: "サンプルレポートを読む" }]
  },
  de: {
    title: "Zahlung mit PayTo",
    eyebrow: "Wir bereiten den Bestellstart vor",
    description:
      "Sobald wir Bestellungen annehmen, möchten wir Ihnen für jede Bestellung einen eigenen PayTo-Zahlungslink oder QR-Code zur Verfügung stellen.",
    blocks: [],
    links: [{ href: "sample-reports", label: "Beispielreports lesen" }]
  }
};

export const pages: Record<Lang, Record<PageKey, PageCopy>> = {
  en: {
    order: {
      title: "Ordering a Report",
      eyebrow: "Ordering with CorePay",
      description:
        "We’re getting ready to accept report orders.",
      blocks: [
        {
          heading: "Ordering reports with CorePay",
          body: [
            "We’re preparing a way to order reports across borders and pay easily with CorePay.",
            "We plan to accept a range of tokens as support expands on Core Blockchain."
          ]
        },
        {
          heading: "Sample reports to read before ordering",
          body: [
            "The sample reports cover Core Blockchain, Steve Jobs, and Leonardo da Vinci.",
            "Read a report to understand yourself better or give one to someone you care about. A reading can also offer a fresh perspective on what’s happening in a business or community."
          ],
          link: { href: "sample-reports", label: "Browse sample reports" }
        }
      ],
      links: [
        { href: corePayUrl, label: "CorePay website" },
        { href: coreBlockchainUrl, label: "Core Blockchain website" }
      ]
    },
    approach: {
      title: "How We Read",
      eyebrow: "Astrology style",
      description:
        "Polar Bird Astrology's astrology style, the role of the three report types, and the boundary of interpretation.",
      blocks: [
        {
          heading: "Reading style",
          body: [
            "Polar Bird Astrology is based on Western astrology and uses a reading style close to psychological and humanistic astrology.",
            "The standard three reports use the tropical zodiac and Placidus houses. The North Node and South Node are read with True Node."
          ]
        },
        {
          heading: "Natal chart",
          body: [
            "A natal chart reading covers basic structure, harder-to-change qualities, and response patterns.",
            "It looks at the rhythm a person or subject carries over time and translates it into language that can support self-understanding and decisions."
          ]
        },
        {
          heading: "Solar return",
          body: [
            "A solar return chart highlights the year’s themes and the situations most likely to bring out a person’s natural qualities.",
            "For a closer look at a particular month or day, turn to a reading that covers a shorter period, such as a new moon cycle."
          ]
        },
        {
          heading: "New moon cycle",
          body: [
            "A new moon reading follows the lunar phases and highlights themes to watch for in everyday decisions.",
            "As you follow the cycle from one new moon to the next, consider what to start with and what to adjust along the way."
          ]
        },
        {
          heading: "Individuals, businesses, and communities",
          body: [
            "For an individual, Polar Bird Astrology translates the chart into feelings, relationships, work, and everyday life.",
            "For a business or community, it translates the same symbols into community atmosphere, participation, trust, public explanation, and operations."
          ]
        },
        {
          heading: "What a reading covers",
          body: [
            "An astrological reading can help you understand yourself, notice patterns and think through your choices.",
            "Medical, legal and investment decisions fall outside the scope of our reports. We do not predict prices or guarantee outcomes. To check a published fact, consult the official source."
          ]
        },
        {
          heading: "How the reports are written",
          body: [
            "You can read the sample report manuscripts alongside the guidelines we use to put our chart interpretations into words."
          ],
          link: { href: repoUrl, label: "View the writing materials on GitHub" }
        }
      ]
    },
    writer: {
      title: "About the Writer",
      eyebrow: "Writer of Polar Bird Astrology",
      description:
        "Polar Bird Astrology turns star rhythms into language for daily choices and action planning.",
      profileImage: {
        src: "/images/profile/writer-profile.jpg?v=privacy-20260607",
        darkSrc: "/images/profile/writer-profile-dark.webp?v=privacy-20260607",
        alt: "Portrait of the Polar Bird Astrology writer"
      },
      descriptionParagraphs: [
        "Polar Bird Astrology turns star rhythms into language for daily choices and action planning.",
        "It does not leave symbolism as vague metaphor. It shapes themes read from natal charts, solar returns, and new moon cycles into concrete, usable sentences."
      ],
      blocks: [
        {
          heading: "What draws me to astrology",
          body: [
            "Looking at the night sky clears my mind.",
            "Sometimes, when I read a chart, the meanings I find in the planetary placements fit together so well that it feels like more than coincidence. That’s one of the things that draws me to astrology.",
            "I do not treat astrology as fortune-telling alone. I aim for concrete, clear readings that can support self-understanding, daily decisions, and action planning."
          ]
        },
        {
          heading: "Writer",
          body: [
            "I am Japanese and graduated from the University of Tokyo.",
            "I live in an old house in the mountains, close to seasonal change and the night sky.",
            "Whether the subject is a person, a business, or a community, I read the chart on its own terms and put it into language the reader can use."
          ]
        },
        {
          heading: "Life and interests",
          body: [
            "I live with a cockatiel and cats.",
            "I am interested in cigars, whisky, and mountain life, and I hold a hunting license.",
            "This way of living and these interests shape a reading style that values nature, time, body awareness, and quiet observation."
          ]
        },
        {
          heading: "Public work",
          body: [
            "Core Cats is another public creative project for the Core Blockchain community.",
            "With both projects, I want to give people in the community something they can enjoy reading and talk about together."
          ],
          link: { href: coreCatsUrl, label: "See Core Cats" }
        }
      ]
    }
  },
  ja: {
    order: {
      title: "レポート注文",
      eyebrow: "CorePayでのご注文",
      description:
        "レポートの注文受付は準備中です。",
      blocks: [
        {
          heading: "CorePayでのレポート注文",
          body: [
            "国境を越えてレポートを注文し、CorePayで手軽に支払えるよう準備しています。",
            `${coreBlockchainJaWithEnglish}の対応に合わせてさまざまなトークンで支払えるようになる予定です。`
          ]
        },
        {
          heading: "注文前に読めるレポート例",
          body: [
            `${coreBlockchainJa}、${steveJobsJa}、${leonardoDaVinciJa}を題材にしたサンプルレポートを公開しています。`,
            "自分を知るために読むのはもちろん、大切な人への贈りものにもできます。事業やコミュニティの動きを観察するための読み物としてもお楽しみいただけます。"
          ],
          link: { href: "sample-reports", label: "サンプル一覧を見る" }
        }
      ],
      links: [
        { href: corePayUrl, label: "CorePay公式サイトを見る" },
        { href: coreBlockchainUrl, label: `${coreBlockchainJa}公式サイトを見る` }
      ]
    },
    approach: {
      title: "読み方と方針",
      eyebrow: "占星術の採用スタイル",
      description:
        "Polar Bird Astrologyが採用している占星術スタイル、3つのレポートの役割、解釈の境界をまとめます。",
      blocks: [
        {
          heading: "採用しているスタイル",
          body: [
            "Polar Bird Astrologyは、西洋占星術をベースに、心理占星術・人間性占星術寄りの読み方を採用しています。",
            "標準の3レポートは、トロピカル方式とプラシーダスハウスを基準にし、ドラゴンヘッド／ドラゴンテイルはTrue Nodeで扱います。"
          ]
        },
        {
          heading: "出生図",
          body: [
            "出生図は、基本構造、変わりにくい性質、反応のパターンを読みます。",
            "その人や対象が長く持ち続けるリズムを見て、自己理解や判断の土台に使える言葉へ翻訳します。"
          ]
        },
        {
          heading: "太陽回帰",
          body: [
            "太陽回帰図からは、その年のテーマと、生まれ持った性質がどんな場面に表れやすいかを読みます。",
            "月ごと、日ごとの動きを詳しく知りたいときは、新月サイクルなど、より短い期間を扱うレポートで確かめます。"
          ]
        },
        {
          heading: "新月サイクル",
          body: [
            "新月サイクルは、新月から次の新月までのリズム、動きやすいテーマ、日々の選択に使える観察点を読みます。",
            "新月から次の新月までの流れに沿って、何から始め、次に何を整えるとよいかを考えます。"
          ]
        },
        {
          heading: "個人と事業・コミュニティ",
          body: [
            "個人の星まわりを読むときは、感情、関係性、仕事、生活の場面へ翻訳します。",
            "事業やコミュニティを読むときは、同じ象徴を、コミュニティの空気、参加、信頼、説明、運用の言葉へ置き換えます。"
          ]
        },
        {
          heading: "解釈の境界",
          body: [
            "占星術レポートは、自己理解や観察、選択の整理に使えるテーマを扱います。",
            "医療・法律・投資に関する判断、価格の予測、成果の保証は扱いません。公表された事実を確かめる際は、公式情報をご覧ください。"
          ]
        },
        {
          heading: "レポートの制作資料",
          body: [
            "サンプルレポートの原稿と、星の配置から読み取ったことを文章にするときの方針を公開しています。"
          ],
          link: { href: repoUrl, label: "GitHubで制作資料を見る" }
        }
      ]
    },
    writer: {
      title: "書き手について",
      eyebrow: "Polar Bird Astrologyの書き手",
      description:
        "Polar Bird Astrologyは、星まわりを日々の選択や行動計画に使える言葉へ翻訳する占星術レポートです。",
      profileImage: {
        src: "/images/profile/writer-profile.jpg?v=privacy-20260607",
        darkSrc: "/images/profile/writer-profile-dark.webp?v=privacy-20260607",
        alt: "Polar Bird Astrologyの書き手のポートレート"
      },
      descriptionParagraphs: [
        "Polar Bird Astrologyは、星まわりを日々の選択や行動計画に使える言葉へ翻訳する占星術レポートです。",
        "象徴を曖昧な比喩だけで終わらせず、出生図、太陽回帰、新月サイクルから読み取れるテーマを、具体的で扱いやすい文章に整えています。"
      ],
      blocks: [
        {
          heading: "占星術への姿勢",
          body: [
            "星空を見上げると、心が洗われる感覚があります。",
            "星の配置を読んでいると、そこに偶然とは思えないほど一貫した意味を感じることがあります。占星術に惹かれる理由のひとつです。",
            "ただの占いとしてではなく、自己理解、日々の意思決定、行動計画に使える読みとして、具体的で分かりやすい鑑定を心がけています。"
          ]
        },
        {
          heading: "書き手",
          body: [
            "日本人です。東京大学を卒業。",
            "山の古民家で暮らし、季節の変化や夜空を近くに感じながら、占星術レポートを書いています。",
            "人、事業、コミュニティのいずれであっても、星まわりを自然に読み、読み手が扱える言葉へ落とし込みます。"
          ]
        },
        {
          heading: "暮らしと趣味",
          body: [
            "オカメインコと猫と暮らしています。",
            "葉巻、ウイスキー、山での暮らしに関心があり、狩猟免許も持っています。",
            "こうした暮らしや関心は、自然、時間、身体感覚、静かな観察を大切にする読み方につながっています。"
          ]
        },
        {
          heading: "公開している制作物",
          body: [
            `Core Catsは、${coreBlockchainJa}のコミュニティに向けて公開している別の制作物です。`,
            "どちらの活動でも、コミュニティの人たちが読んで楽しめて、会話のきっかけにもできるものを届けたいと思っています。"
          ],
          link: { href: coreCatsUrl, label: "Core Catsを見る" }
        }
      ]
    }
  },
  de: {
    order: {
      title: "Reportbestellung",
      eyebrow: "Bestellung mit CorePay",
      description:
        "Wir bereiten alles vor, um Bestellungen für die Reports entgegenzunehmen.",
      blocks: [
        {
          heading: "Bestellung und Zahlung mit CorePay",
          body: [
            "Wir arbeiten daran, dass Sie Reports über Ländergrenzen hinweg bestellen und bequem mit CorePay bezahlen können.",
            "Für die Zahlung sind verschiedene Token vorgesehen, sofern Core Blockchain sie unterstützt."
          ]
        },
        {
          heading: "Beispielreports vor der Bestellung",
          body: [
            "Die Beispielreports behandeln Core Blockchain, Steve Jobs und Leonardo da Vinci.",
            "Sie können einen Report lesen, um sich selbst besser kennenzulernen, oder ihn einem Menschen schenken, der Ihnen nahesteht. Die Reports bieten auch einen astrologischen Blick darauf, wie sich ein Unternehmen oder eine Community entwickelt."
          ],
          link: { href: "sample-reports", label: "Zur Übersicht der Beispielreports" }
        }
      ],
      links: [
        { href: corePayUrl, label: "CorePay-Website" },
        { href: coreBlockchainUrl, label: "Website von Core Blockchain" }
      ]
    },
    approach: {
      title: "Leseweise und Grundsätze",
      eyebrow: "Astrologischer Stil",
      description:
        "Hier erfahren Sie, wie Polar Bird Astrology Horoskope deutet, welche Fragen die drei Reportarten beantworten und wo die Grenzen der Deutung liegen.",
      blocks: [
        {
          heading: "Verwendeter Stil",
          body: [
            "Polar Bird Astrology basiert auf westlicher Astrologie und orientiert sich an psychologischer und humanistischer Astrologie.",
            "Alle drei Reportarten beruhen auf dem tropischen Tierkreis und dem Häusersystem nach Placidus. Den aufsteigenden und den absteigenden Mondknoten deuten wir anhand ihrer wahren Position (True Node)."
          ]
        },
        {
          heading: "Radix",
          body: [
            "Im Geburtshoroskop, der Radix, lesen wir, welche Eigenschaften Bestand haben und welche Reaktionen sich wiederholen.",
            "Wir beschreiben diese wiederkehrenden Muster so, dass sie Ihnen helfen, sich selbst oder das Thema des Reports besser zu verstehen und Entscheidungen zu treffen."
          ]
        },
        {
          heading: "Solar Return",
          body: [
            "Das Solarhoroskop zeigt, welche Themen das Jahr prägen und in welchen Situationen die im Geburtshoroskop angelegten Eigenschaften zum Tragen kommen.",
            "Wenn Sie einzelne Monate oder Tage genauer betrachten möchten, helfen Reports zu kürzeren Zeiträumen, etwa zum Neumondzyklus."
          ]
        },
        {
          heading: "Neumondzyklus",
          body: [
            "Der Neumondreport folgt dem Rhythmus der Mondphasen. Er zeigt, welche Themen während des Zyklus in den Vordergrund treten und worauf Sie bei Entscheidungen im Alltag achten können.",
            "Von einem Neumond zum nächsten fragen wir, womit es sich zu beginnen lohnt und was danach Aufmerksamkeit braucht."
          ]
        },
        {
          heading: "Einzelpersonen, Unternehmen und Communities",
          body: [
            "Im Horoskop eines Menschen beziehen wir die Konstellationen auf Gefühle, Beziehungen, Arbeit und Alltag.",
            "Bei Unternehmen und Communities deuten wir dieselben Symbole mit Blick auf die Stimmung unter den Beteiligten, ihr Vertrauen und die Frage, wie sie mitwirken, ihre Arbeit erklären und den Betrieb organisieren."
          ]
        },
        {
          heading: "Grenzen der Deutung",
          body: [
            "Die Reports helfen Ihnen, sich selbst besser zu verstehen, Beobachtungen einzuordnen und Entscheidungen abzuwägen.",
            "Medizinische und rechtliche Entscheidungen, Anlageentscheidungen, Preisprognosen und Erfolgsgarantien sind nicht Gegenstand der Reports. Veröffentlichte Fakten können Sie in den offiziellen Quellen nachprüfen."
          ]
        },
        {
          heading: "Materialien zu den Reports",
          body: [
            "Wir veröffentlichen die Manuskripte der Beispielreports und die Grundsätze, nach denen wir unsere Deutungen der Konstellationen in Worte fassen."
          ],
          link: { href: repoUrl, label: "Materialien auf GitHub ansehen" }
        }
      ]
    },
    writer: {
      title: "Über den Autor",
      eyebrow: "Autor von Polar Bird Astrology",
      description:
        "Für Polar Bird Astrology deute ich Konstellationen mit Blick auf die Entscheidungen, die im Alltag anstehen, und die nächsten Schritte, die sich daraus ergeben.",
      profileImage: {
        src: "/images/profile/writer-profile.jpg?v=privacy-20260607",
        darkSrc: "/images/profile/writer-profile-dark.webp?v=privacy-20260607",
        alt: "Porträt des Autors von Polar Bird Astrology"
      },
      descriptionParagraphs: [
        "Für Polar Bird Astrology deute ich Konstellationen mit Blick auf die Entscheidungen, die im Alltag anstehen, und die nächsten Schritte, die sich daraus ergeben.",
        "Was ich in der Radix, im Solarhoroskop und im Neumondzyklus erkenne, beschreibe ich so konkret, dass die astrologischen Symbole im Alltag greifbar werden."
      ],
      blocks: [
        {
          heading: "Astrologische Haltung",
          body: [
            "Wenn ich in den Sternenhimmel schaue, wird mein Kopf wieder klar.",
            "Wenn ich ein Horoskop deute, fügen sich die einzelnen Konstellationen für mich manchmal so schlüssig zusammen, dass ich kaum an Zufall glauben kann. Das ist einer der Gründe, warum mich die Astrologie fasziniert.",
            "Für mich geht Astrologie über die Frage nach der Zukunft hinaus. Ich möchte so konkret und verständlich schreiben, dass meine Deutungen helfen, sich selbst besser zu verstehen, im Alltag Entscheidungen zu treffen und die nächsten Schritte zu planen."
          ]
        },
        {
          heading: "Autor",
          body: [
            "Ich bin Japaner und habe mein Studium an der Universität Tokio abgeschlossen.",
            "Meine Reports schreibe ich in einem alten Haus in den Bergen. Hier erlebe ich den Wechsel der Jahreszeiten und den Nachthimmel ganz unmittelbar.",
            "Bei jeder Deutung halte ich mich an das, was die Konstellationen nahelegen, und suche dafür Worte, mit denen Sie etwas anfangen können. Das gilt für Menschen ebenso wie für Unternehmen und Communities."
          ]
        },
        {
          heading: "Leben und Interessen",
          body: [
            "Ich lebe mit einem Nymphensittich und Katzen.",
            "Ich interessiere mich für Zigarren, Whisky und das Leben in den Bergen und besitze auch einen Jagdschein.",
            "Diese Lebensweise und Interessen prägen eine Leseweise, die Natur, Zeit, Körpergefühl und stille Beobachtung ernst nimmt."
          ]
        },
        {
          heading: "Öffentliche Arbeiten",
          body: [
            "Core Cats ist ein weiteres öffentliches Kreativprojekt für die Community rund um Core Blockchain.",
            "Mit beiden Projekten möchte ich den Menschen in der Community etwas geben, das sie gern lesen und das sie miteinander ins Gespräch bringt."
          ],
          link: { href: coreCatsUrl, label: "Core Cats ansehen" }
        }
      ]
    }
  }
};
