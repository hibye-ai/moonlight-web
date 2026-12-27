try {
    const raw = localStorage.getItem("mlSettings");
    const parsed = raw ? JSON.parse(raw) : null;
    const aliases = { zh: "zh-CN", zh_CN: "zh-CN", pt: "pt-BR", pt_BR: "pt-BR", ko: "ko-KR", ko_KR: "ko-KR" };
    const requested = parsed && parsed.language ? parsed.language : "ko-KR";
    const language = aliases[requested] || (["en", "zh-CN", "pt-BR", "fr-FR", "ko-KR"].includes(requested) ? requested : "ko-KR");
    const themeMode = parsed && ["system", "dark", "light"].includes(parsed.theme) ? parsed.theme : "dark";
    const theme = themeMode === "system"
        ? (window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark")
        : themeMode;
    document.documentElement.dataset.themeMode = themeMode;
    document.documentElement.dataset.theme = theme;
    document.documentElement.lang = language;
    document.documentElement.translate = false;
    document.documentElement.classList.add("notranslate");
} catch (_err) { }
