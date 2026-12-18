/** Layout command labels. */
export const zh = { back: '返回', forward: '前进', toggle: '展开／收起左侧栏' }
/** English labels for the same layout commands. */
export const en: Record<keyof typeof zh, string> = { back: 'Back', forward: 'Forward', toggle: 'Toggle left sidebar' }

/** Japanese copy, checked against the English keys. */
export const ja = { back: '戻る', forward: '進む', toggle: '左サイドバーを切り替え' } satisfies Record<keyof typeof en, string>

/** Spanish dictionary, checked against the English keys. */
export const es = { back: 'Atrás', forward: 'Adelante', toggle: 'Alternar barra lateral izquierda' } satisfies Record<keyof typeof en, string>

/** French dictionary, checked against the English keys. */
export const fr = { back: 'Précédent', forward: 'Suivant', toggle: 'Basculer la barre latérale gauche' } satisfies Record<keyof typeof en, string>

/** German dictionary, checked against the English keys. */
export const de = { back: 'Zurück', forward: 'Vorwärts', toggle: 'Linke Seitenleiste umschalten' } satisfies Record<keyof typeof en, string>

/** Russian dictionary, checked against the English keys. */
export const ru = { back: 'Назад', forward: 'Вперёд', toggle: 'Переключить левую боковую панель' } satisfies Record<keyof typeof en, string>

/** Portuguese dictionary, checked against the English keys. */
export const pt = { back: 'Voltar', forward: 'Avançar', toggle: 'Alternar barra lateral esquerda' } satisfies Record<keyof typeof en, string>
