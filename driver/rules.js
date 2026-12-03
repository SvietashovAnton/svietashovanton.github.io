'use strict';
/* Раздел «Режим труда и отдыха»: Регламент (ЕС) 561/2006 с изменениями 2020/1054 (Пакет мобильности),
   Директива 2002/15/ЕС, Регламент 165/2014 (тахограф). Тексты на 4 языках + схемы.
   Схема: сегменты { k: drive|brk|rest|work|ext, w: длительность, t: подпись }. */

const RT_DIAG = {
  drive9:  [{ k: 'drive', w: 4.5, t: '4:30' }, { k: 'brk', w: 0.75, t: "45'" }, { k: 'drive', w: 4.5, t: '4:30' }],
  drive10: [{ k: 'drive', w: 4.5, t: '4:30' }, { k: 'brk', w: 0.75, t: "45'" }, { k: 'drive', w: 4.5, t: '4:30' }, { k: 'brk', w: 0.75, t: "45'" }, { k: 'drive', w: 1, t: '1{h}' }],
  split:   [{ k: 'drive', w: 2, t: '2:00' }, { k: 'brk', w: 0.4, t: "15'" }, { k: 'drive', w: 2.5, t: '2:30' }, { k: 'brk', w: 0.6, t: "30'" }, { k: 'drive', w: 4.5, t: '4:30' }],
  extend:  [{ k: 'drive', w: 4.5, t: '4:30' }, { k: 'brk', w: 0.75, t: "45'" }, { k: 'drive', w: 4.5, t: '4:30' }, { k: 'brk', w: 0.5, t: "30'" }, { k: 'ext', w: 2, t: '+2{h}' }],
  day11:   [{ k: 'work', w: 13, t: '13{h}' }, { k: 'rest', w: 11, t: '11{h}' }],
  day12:   [{ k: 'work', w: 6, t: '' }, { k: 'rest', w: 3, t: '3{h}' }, { k: 'work', w: 6, t: '' }, { k: 'rest', w: 9, t: '9{h}' }],
  day9:    [{ k: 'work', w: 15, t: '15{h}' }, { k: 'rest', w: 9, t: '9{h}' }],
  crew:    [{ k: 'work', w: 21, t: '21{h}' }, { k: 'rest', w: 9, t: '9{h}' }],
  weeks:   [{ k: 'rest', w: 24, t: '24{h}' }, { k: 'rest', w: 45, t: '45{h}' }, { k: 'rest', w: 45, t: '45{h}' }, { k: 'rest', w: 45, t: '45{h}' }, { k: 'ext', w: 21, t: '+21{h}' }],
};

const RT = {
  ru: {
    h: 'ч',
    legend: { drive: 'вождение', brk: 'перерыв', rest: 'отдых', work: 'смена', ext: 'продление / компенсация' },
    diag: {
      drive9: 'Обычный день — до 9 ч вождения', drive10: '2 раза в неделю — до 10 ч',
      split: 'Перерыв частями: 15 мин + 30 мин', extend: 'Продление до 2 ч, чтобы доехать домой',
      day11: 'Регулярный отдых 11 ч → смена до 13 ч', day12: 'Разделённый отдых 3 ч + 9 ч',
      day9: 'Сокращённый отдых 9 ч → смена до 15 ч', crew: 'Экипаж из 2 водителей: 9 ч отдыха в течение 30 ч',
      weeks: 'Пример 4 недель: 24 → 45 → 45 → 45 + 21 (компенсация)',
    },
    intro: 'Регламент (ЕС) 561/2006 с изменениями Пакета мобильности (с 20.08.2020), Директива 2002/15/ЕС. <b>Неделя</b> — с понедельника 00:00 до воскресенья 24:00. <b>Сутки водителя</b> — 24 ч с начала работы после ежедневного или еженедельного отдыха.',
    s: [
      { h: 'Время вождения', d: ['drive9', 'drive10', 'split'], li: [
        'Непрерывное вождение — не более <b>4 ч 30 мин</b>, затем перерыв не менее <b>45 мин</b>.',
        'Перерыв можно разделить: сначала не менее <b>15 мин</b>, потом не менее <b>30 мин</b> — только в таком порядке.',
        'В сутки — не более <b>9 ч</b>; не чаще <b>2 раз в неделю</b> — до <b>10 ч</b>.',
        'За неделю — не более <b>56 ч</b>; за любые 2 недели подряд — не более <b>90 ч</b> (например, 56 + 34).',
        'Поездка на другой машине к месту приёма грузовика записывается как «прочая работа».',
      ] },
      { h: 'Продление вождения (ст. 12)', d: ['extend'], li: [
        'Только в исключительной ситуации и если это не угрожает безопасности — чтобы доехать до базы работодателя или домой на отдых.',
        'До <b>1 ч</b> сверх суточного и недельного лимита — чтобы начать ежедневный или еженедельный отдых.',
        'До <b>2 ч</b> — чтобы начать <b>регулярный еженедельный отдых</b>; перед этим обязателен перерыв <b>30 мин</b> (или 45 мин, если до него было 4 ч 30 мин вождения).',
        'Причину нужно вписать вручную на распечатке тахографа не позднее прибытия на место.',
        'Дополнительное время компенсируется равным отдыхом, присоединённым к любому отдыху, до конца <b>3-й недели</b> после превышения.',
        'Продление может сдвинуть начало суточного отдыха — для одного водителя это допустимо. Для экипажа из 2 водителей выйти за 30 ч нельзя.',
      ] },
      { h: 'Ежедневный отдых — 1 водитель', d: ['day11', 'day12', 'day9'], li: [
        'Ежедневный отдых должен закончиться в течение <b>24 ч</b> после окончания предыдущего ежедневного или еженедельного отдыха.',
        '<b>Регулярный</b> — не менее <b>11 ч</b> подряд → смена (работа + перерывы) до <b>13 ч</b>.',
        '<b>Разделённый</b> — <b>3 ч + 9 ч</b> (сначала 3, потом 9), всего 12 ч; считается регулярным.',
        '<b>Сокращённый</b> — от <b>9 до 11 ч</b> → смена до <b>15 ч</b>. Не более <b>3 раз</b> между двумя еженедельными отдыхами, компенсировать не нужно.',
        'Ежедневный и сокращённый еженедельный отдых можно проводить в кабине, если есть спальное место и машина стоит.',
      ] },
      { h: 'Экипаж из 2 водителей', d: ['crew'], li: [
        'В течение <b>30 ч</b> после окончания ежедневного или еженедельного отдыха каждый водитель должен взять новый ежедневный отдых не менее <b>9 ч</b>.',
        'В первый час присутствие второго водителя необязательно, дальше оба должны быть в машине.',
        'Перерыв 45 мин можно провести в едущей машине, если не помогаешь водителю. Ежедневный отдых в движении не засчитывается.',
      ] },
      { h: 'Паром и поезд', li: [
        'Регулярный ежедневный отдых можно прервать не более <b>2 раз</b>, всего не более <b>1 ч</b> (заезд и выезд).',
        'То же для регулярного еженедельного отдыха, если поездка длится <b>8 ч и более</b>.',
        'Обязателен доступ к спальной каюте или койке.',
      ] },
      { h: 'Еженедельный отдых', d: ['weeks'], li: [
        '<b>Регулярный</b> — не менее <b>45 ч</b>, <b>сокращённый</b> — не менее <b>24 ч</b>.',
        'Начать еженедельный отдых нужно не позднее чем через <b>6 периодов по 24 ч</b> (6 × 24) после окончания предыдущего.',
        'За любые 2 недели подряд: 2 регулярных отдыха или 1 регулярный + 1 сокращённый.',
        'Сокращение компенсируется одним блоком, присоединённым к другому отдыху не менее 9 ч, до конца <b>3-й недели</b> после неё.',
        'Международные перевозки: можно 2 сокращённых отдыха подряд вне страны базы, если за 4 недели подряд есть минимум 4 еженедельных отдыха, из них не менее 2 регулярных. Компенсация — перед следующим регулярным отдыхом.',
        '<b>Регулярный еженедельный отдых (45 ч и больше) в кабине проводить нельзя</b> — только в жилье с удобствами за счёт работодателя.',
        'Отдых, приходящийся на 2 недели, засчитывается в одну из них.',
      ] },
      { h: 'Возвращение домой', li: [
        'Работодатель организует возвращение водителя на базу или домой каждые <b>4 недели</b> (каждые <b>3 недели</b>, если были 2 сокращённых еженедельных отдыха подряд).',
        'Грузовик должен возвращаться в страну регистрации предприятия не реже раза в <b>8 недель</b>.',
      ] },
      { h: 'Рабочее время (Директива 2002/15/ЕС)', li: [
        'Рабочее время (вождение + прочая работа) — не более <b>60 ч</b> в неделю, в среднем не более <b>48 ч</b> за 4 месяца.',
        'Перерывы: при работе от 6 до 9 ч — не менее <b>30 мин</b>, более 9 ч — не менее <b>45 мин</b> (части не короче 15 мин). Нельзя работать более 6 ч подряд без перерыва.',
        'Если есть ночная работа — не более <b>10 ч</b> рабочего времени за 24 ч.',
      ] },
      { h: 'Тахограф', li: [
        'При проверке водитель должен предъявить записи за текущий день и предыдущие <b>56 дней</b>: карта водителя, распечатки, ручные записи.',
        'Пересечение границы: отметить страну на первой подходящей остановке после границы (умный тахограф 2-го поколения делает это сам).',
        'Работа вне машины (погрузка, мойка, ремонт) и время без карты вносятся вручную.',
        'Карту водителя нельзя передавать другим; поломку или потерю карты нужно сообщить и вести распечатки.',
      ] },
    ],
    note: 'Нормы приведены в упрощённом виде для подсказки. Главный документ — тахограф и сам Регламент; детали и штрафы зависят от страны. Приложение считает только 13/15 ч и сокращённые паузы по кнопкам «Начать / Закончить смену».',
  },

  uk: {
    h: 'год',
    legend: { drive: 'керування', brk: 'перерва', rest: 'відпочинок', work: 'зміна', ext: 'продовження / компенсація' },
    diag: {
      drive9: 'Звичайний день — до 9 год керування', drive10: '2 рази на тиждень — до 10 год',
      split: 'Перерва частинами: 15 хв + 30 хв', extend: 'Продовження до 2 год, щоб доїхати додому',
      day11: 'Регулярний відпочинок 11 год → зміна до 13 год', day12: 'Розділений відпочинок 3 год + 9 год',
      day9: 'Скорочений відпочинок 9 год → зміна до 15 год', crew: 'Екіпаж із 2 водіїв: 9 год відпочинку протягом 30 год',
      weeks: 'Приклад 4 тижнів: 24 → 45 → 45 → 45 + 21 (компенсація)',
    },
    intro: 'Регламент (ЄС) 561/2006 зі змінами Пакета мобільності (з 20.08.2020), Директива 2002/15/ЄС. <b>Тиждень</b> — з понеділка 00:00 до неділі 24:00. <b>Доба водія</b> — 24 год від початку роботи після щоденного або щотижневого відпочинку.',
    s: [
      { h: 'Час керування', d: ['drive9', 'drive10', 'split'], li: [
        'Безперервне керування — не більше <b>4 год 30 хв</b>, потім перерва не менше <b>45 хв</b>.',
        'Перерву можна розділити: спочатку не менше <b>15 хв</b>, потім не менше <b>30 хв</b> — лише в такому порядку.',
        'За добу — не більше <b>9 год</b>; не частіше <b>2 разів на тиждень</b> — до <b>10 год</b>.',
        'За тиждень — не більше <b>56 год</b>; за будь-які 2 тижні поспіль — не більше <b>90 год</b> (наприклад, 56 + 34).',
        'Поїздка іншим авто до місця прийому вантажівки записується як «інша робота».',
      ] },
      { h: 'Продовження керування (ст. 12)', d: ['extend'], li: [
        'Лише у виняткових обставинах і якщо це не загрожує безпеці — щоб доїхати до бази роботодавця або додому на відпочинок.',
        'До <b>1 год</b> понад добовий і тижневий ліміт — щоб розпочати щоденний або щотижневий відпочинок.',
        'До <b>2 год</b> — щоб розпочати <b>регулярний щотижневий відпочинок</b>; перед цим обов’язкова перерва <b>30 хв</b> (або 45 хв, якщо перед нею було 4 год 30 хв керування).',
        'Причину треба вписати вручну на роздруківці тахографа не пізніше прибуття на місце.',
        'Додатковий час компенсується рівним відпочинком, приєднаним до будь-якого відпочинку, до кінця <b>3-го тижня</b> після перевищення.',
        'Продовження може зсунути початок добового відпочинку — для одного водія це допустимо. Для екіпажу з 2 водіїв вийти за 30 год не можна.',
      ] },
      { h: 'Щоденний відпочинок — 1 водій', d: ['day11', 'day12', 'day9'], li: [
        'Щоденний відпочинок має закінчитися протягом <b>24 год</b> після завершення попереднього щоденного або щотижневого відпочинку.',
        '<b>Регулярний</b> — не менше <b>11 год</b> поспіль → зміна (робота + перерви) до <b>13 год</b>.',
        '<b>Розділений</b> — <b>3 год + 9 год</b> (спочатку 3, потім 9), разом 12 год; вважається регулярним.',
        '<b>Скорочений</b> — від <b>9 до 11 год</b> → зміна до <b>15 год</b>. Не більше <b>3 разів</b> між двома щотижневими відпочинками, компенсувати не потрібно.',
        'Щоденний і скорочений щотижневий відпочинок можна проводити в кабіні, якщо є спальне місце й авто стоїть.',
      ] },
      { h: 'Екіпаж із 2 водіїв', d: ['crew'], li: [
        'Протягом <b>30 год</b> після завершення щоденного або щотижневого відпочинку кожен водій має взяти новий щоденний відпочинок не менше <b>9 год</b>.',
        'У першу годину присутність другого водія необов’язкова, далі обидва мають бути в авто.',
        'Перерву 45 хв можна провести в авто, що їде, якщо не допомагаєш водієві. Щоденний відпочинок у русі не зараховується.',
      ] },
      { h: 'Пором і поїзд', li: [
        'Регулярний щоденний відпочинок можна перервати не більше <b>2 разів</b>, разом не більше <b>1 год</b> (заїзд і виїзд).',
        'Те саме для регулярного щотижневого відпочинку, якщо поїздка триває <b>8 год і більше</b>.',
        'Обов’язковий доступ до спальної каюти або койки.',
      ] },
      { h: 'Щотижневий відпочинок', d: ['weeks'], li: [
        '<b>Регулярний</b> — не менше <b>45 год</b>, <b>скорочений</b> — не менше <b>24 год</b>.',
        'Розпочати щотижневий відпочинок треба не пізніше ніж через <b>6 періодів по 24 год</b> (6 × 24) після закінчення попереднього.',
        'За будь-які 2 тижні поспіль: 2 регулярні відпочинки або 1 регулярний + 1 скорочений.',
        'Скорочення компенсується одним блоком, приєднаним до іншого відпочинку не менше 9 год, до кінця <b>3-го тижня</b> після нього.',
        'Міжнародні перевезення: можна 2 скорочені відпочинки поспіль поза країною бази, якщо за 4 тижні поспіль є щонайменше 4 щотижневі відпочинки, з них не менше 2 регулярних. Компенсація — перед наступним регулярним відпочинком.',
        '<b>Регулярний щотижневий відпочинок (45 год і більше) у кабіні проводити не можна</b> — лише в житлі зі зручностями за рахунок роботодавця.',
        'Відпочинок, що припадає на 2 тижні, зараховується до одного з них.',
      ] },
      { h: 'Повернення додому', li: [
        'Роботодавець організовує повернення водія на базу або додому кожні <b>4 тижні</b> (кожні <b>3 тижні</b>, якщо були 2 скорочені щотижневі відпочинки поспіль).',
        'Вантажівка має повертатися до країни реєстрації підприємства не рідше одного разу на <b>8 тижнів</b>.',
      ] },
      { h: 'Робочий час (Директива 2002/15/ЄС)', li: [
        'Робочий час (керування + інша робота) — не більше <b>60 год</b> на тиждень, у середньому не більше <b>48 год</b> за 4 місяці.',
        'Перерви: при роботі від 6 до 9 год — не менше <b>30 хв</b>, понад 9 год — не менше <b>45 хв</b> (частини не коротші за 15 хв). Не можна працювати понад 6 год поспіль без перерви.',
        'Якщо є нічна робота — не більше <b>10 год</b> робочого часу за 24 год.',
      ] },
      { h: 'Тахограф', li: [
        'Під час перевірки водій має показати записи за поточний день і попередні <b>56 днів</b>: картка водія, роздруківки, ручні записи.',
        'Перетин кордону: позначити країну на першій зручній зупинці після кордону (смарт-тахограф 2-го покоління робить це сам).',
        'Робота поза авто (завантаження, мийка, ремонт) і час без картки вносяться вручну.',
        'Картку водія не можна передавати іншим; про поломку чи втрату картки треба повідомити й вести роздруківки.',
      ] },
    ],
    note: 'Норми наведено спрощено як підказку. Головний документ — тахограф і сам Регламент; деталі та штрафи залежать від країни. Застосунок рахує лише 13/15 год і скорочені перерви за кнопками «Почати / Завершити зміну».',
  },

  pl: {
    h: 'h',
    legend: { drive: 'jazda', brk: 'przerwa', rest: 'odpoczynek', work: 'zmiana', ext: 'wydłużenie / rekompensata' },
    diag: {
      drive9: 'Zwykły dzień — do 9 h jazdy', drive10: '2 razy w tygodniu — do 10 h',
      split: 'Przerwa dzielona: 15 min + 30 min', extend: 'Wydłużenie do 2 h, by dojechać do domu',
      day11: 'Regularny odpoczynek 11 h → zmiana do 13 h', day12: 'Odpoczynek dzielony 3 h + 9 h',
      day9: 'Skrócony odpoczynek 9 h → zmiana do 15 h', crew: 'Załoga 2 kierowców: 9 h odpoczynku w ciągu 30 h',
      weeks: 'Przykład 4 tygodni: 24 → 45 → 45 → 45 + 21 (rekompensata)',
    },
    intro: 'Rozporządzenie (WE) 561/2006 ze zmianami Pakietu Mobilności (od 20.08.2020), Dyrektywa 2002/15/WE. <b>Tydzień</b> — od poniedziałku 00:00 do niedzieli 24:00. <b>Doba kierowcy</b> — 24 h od rozpoczęcia pracy po odpoczynku dziennym lub tygodniowym.',
    s: [
      { h: 'Czas jazdy', d: ['drive9', 'drive10', 'split'], li: [
        'Jazda ciągła — maks. <b>4 h 30 min</b>, potem przerwa min. <b>45 min</b>.',
        'Przerwę można podzielić: najpierw min. <b>15 min</b>, potem min. <b>30 min</b> — tylko w tej kolejności.',
        'Dziennie — maks. <b>9 h</b>; nie częściej niż <b>2 razy w tygodniu</b> — do <b>10 h</b>.',
        'Tygodniowo — maks. <b>56 h</b>; w dowolnych 2 kolejnych tygodniach — maks. <b>90 h</b> (np. 56 + 34).',
        'Dojazd innym pojazdem do miejsca przejęcia ciężarówki zapisuje się jako „inna praca”.',
      ] },
      { h: 'Wydłużenie jazdy (art. 12)', d: ['extend'], li: [
        'Tylko w wyjątkowej sytuacji i bez zagrożenia dla bezpieczeństwa — by dojechać do bazy pracodawcy lub do domu na odpoczynek.',
        'Do <b>1 h</b> ponad limit dzienny i tygodniowy — by rozpocząć odpoczynek dzienny lub tygodniowy.',
        'Do <b>2 h</b> — by rozpocząć <b>regularny odpoczynek tygodniowy</b>; wcześniej obowiązkowa przerwa <b>30 min</b> (lub 45 min, jeśli przed nią było 4 h 30 min jazdy).',
        'Powód trzeba wpisać ręcznie na wydruku z tachografu najpóźniej po dotarciu na miejsce.',
        'Dodatkowy czas rekompensuje się równym odpoczynkiem dołączonym do dowolnego odpoczynku do końca <b>3. tygodnia</b> po przekroczeniu.',
        'Wydłużenie może przesunąć początek odpoczynku dziennego — dla jednego kierowcy jest to dozwolone. Załoga 2 kierowców nie może przekroczyć 30 h.',
      ] },
      { h: 'Odpoczynek dzienny — 1 kierowca', d: ['day11', 'day12', 'day9'], li: [
        'Odpoczynek dzienny musi się zakończyć w ciągu <b>24 h</b> od końca poprzedniego odpoczynku dziennego lub tygodniowego.',
        '<b>Regularny</b> — min. <b>11 h</b> bez przerwy → zmiana (praca + przerwy) do <b>13 h</b>.',
        '<b>Dzielony</b> — <b>3 h + 9 h</b> (najpierw 3, potem 9), razem 12 h; liczy się jako regularny.',
        '<b>Skrócony</b> — od <b>9 do 11 h</b> → zmiana do <b>15 h</b>. Maks. <b>3 razy</b> między dwoma odpoczynkami tygodniowymi, bez rekompensaty.',
        'Odpoczynek dzienny i skrócony tygodniowy można spędzić w kabinie, jeśli jest miejsce do spania, a pojazd stoi.',
      ] },
      { h: 'Załoga 2 kierowców', d: ['crew'], li: [
        'W ciągu <b>30 h</b> od końca odpoczynku dziennego lub tygodniowego każdy kierowca musi odebrać nowy odpoczynek dzienny min. <b>9 h</b>.',
        'W pierwszej godzinie obecność drugiego kierowcy nie jest obowiązkowa, potem obaj muszą być w pojeździe.',
        'Przerwę 45 min można odebrać w jadącym pojeździe, jeśli nie pomaga się kierowcy. Odpoczynek dzienny w ruchu się nie liczy.',
      ] },
      { h: 'Prom i pociąg', li: [
        'Regularny odpoczynek dzienny można przerwać maks. <b>2 razy</b>, łącznie maks. <b>1 h</b> (wjazd i zjazd).',
        'To samo dotyczy regularnego odpoczynku tygodniowego, jeśli podróż trwa <b>8 h lub dłużej</b>.',
        'Obowiązkowy dostęp do kabiny sypialnej lub koi.',
      ] },
      { h: 'Odpoczynek tygodniowy', d: ['weeks'], li: [
        '<b>Regularny</b> — min. <b>45 h</b>, <b>skrócony</b> — min. <b>24 h</b>.',
        'Odpoczynek tygodniowy trzeba rozpocząć najpóźniej po <b>6 okresach 24-godzinnych</b> (6 × 24) od końca poprzedniego.',
        'W dowolnych 2 kolejnych tygodniach: 2 regularne odpoczynki lub 1 regularny + 1 skrócony.',
        'Skrócenie rekompensuje się w całości, dołączając do innego odpoczynku min. 9 h, do końca <b>3. tygodnia</b> po nim.',
        'Transport międzynarodowy: można odebrać 2 skrócone odpoczynki z rzędu poza krajem bazy, jeśli w 4 kolejnych tygodniach są min. 4 odpoczynki tygodniowe, w tym min. 2 regularne. Rekompensata — przed następnym regularnym odpoczynkiem.',
        '<b>Regularnego odpoczynku tygodniowego (45 h i więcej) nie wolno spędzać w kabinie</b> — tylko w kwaterze z udogodnieniami na koszt pracodawcy.',
        'Odpoczynek przypadający na 2 tygodnie zalicza się do jednego z nich.',
      ] },
      { h: 'Powrót do domu', li: [
        'Pracodawca organizuje powrót kierowcy do bazy lub do domu co <b>4 tygodnie</b> (co <b>3 tygodnie</b>, jeśli były 2 skrócone odpoczynki tygodniowe z rzędu).',
        'Ciężarówka musi wracać do kraju siedziby firmy co najmniej raz na <b>8 tygodni</b>.',
      ] },
      { h: 'Czas pracy (Dyrektywa 2002/15/WE)', li: [
        'Czas pracy (jazda + inna praca) — maks. <b>60 h</b> tygodniowo, średnio maks. <b>48 h</b> w okresie 4 miesięcy.',
        'Przerwy: przy pracy od 6 do 9 h — min. <b>30 min</b>, powyżej 9 h — min. <b>45 min</b> (części min. 15 min). Nie wolno pracować dłużej niż 6 h bez przerwy.',
        'Przy pracy w nocy — maks. <b>10 h</b> czasu pracy w ciągu 24 h.',
      ] },
      { h: 'Tachograf', li: [
        'Podczas kontroli kierowca musi okazać zapisy z bieżącego dnia i poprzednich <b>56 dni</b>: karta kierowcy, wydruki, wpisy ręczne.',
        'Przekroczenie granicy: wpisać kraj na pierwszym odpowiednim postoju po granicy (inteligentny tachograf 2. generacji robi to sam).',
        'Praca poza pojazdem (załadunek, mycie, naprawa) i czas bez karty wprowadza się ręcznie.',
        'Karty kierowcy nie wolno przekazywać innym; awarię lub utratę karty trzeba zgłosić i prowadzić wydruki.',
      ] },
    ],
    note: 'Przepisy podano w uproszczeniu jako podpowiedź. Najważniejszy jest tachograf i samo Rozporządzenie; szczegóły i kary zależą od kraju. Aplikacja liczy tylko 13/15 h i skrócone odpoczynki na podstawie przycisków „Rozpocznij / Zakończ zmianę”.',
  },

  en: {
    h: 'h',
    legend: { drive: 'driving', brk: 'break', rest: 'rest', work: 'duty', ext: 'extension / compensation' },
    diag: {
      drive9: 'Normal day — up to 9 h driving', drive10: 'Twice a week — up to 10 h',
      split: 'Split break: 15 min + 30 min', extend: 'Up to 2 h extension to get home',
      day11: 'Regular rest 11 h → duty up to 13 h', day12: 'Split rest 3 h + 9 h',
      day9: 'Reduced rest 9 h → duty up to 15 h', crew: 'Two-driver crew: 9 h rest within 30 h',
      weeks: '4-week example: 24 → 45 → 45 → 45 + 21 (compensation)',
    },
    intro: 'Regulation (EC) 561/2006 as amended by the Mobility Package (from 20.08.2020), Directive 2002/15/EC. <b>Week</b> — Monday 00:00 to Sunday 24:00. <b>Driver’s day</b> — 24 h from the start of work after a daily or weekly rest.',
    s: [
      { h: 'Driving time', d: ['drive9', 'drive10', 'split'], li: [
        'Continuous driving — max <b>4 h 30 min</b>, then a break of at least <b>45 min</b>.',
        'The break may be split: first at least <b>15 min</b>, then at least <b>30 min</b> — only in this order.',
        'Daily — max <b>9 h</b>; up to <b>10 h</b> no more than <b>twice a week</b>.',
        'Weekly — max <b>56 h</b>; any 2 consecutive weeks — max <b>90 h</b> (e.g. 56 + 34).',
        'Travelling in another vehicle to take over the truck is recorded as “other work”.',
      ] },
      { h: 'Extending driving (Art. 12)', d: ['extend'], li: [
        'Only in exceptional circumstances and without endangering road safety — to reach the employer’s base or home for a rest.',
        'Up to <b>1 h</b> over the daily and weekly limit — to start a daily or weekly rest.',
        'Up to <b>2 h</b> — to start a <b>regular weekly rest</b>; a <b>30 min</b> break is required before it (or 45 min after 4 h 30 min of driving).',
        'Write the reason by hand on the tachograph printout at the latest on arrival.',
        'The extra time is compensated by equal rest added to any rest period by the end of the <b>3rd week</b> after the exceedance.',
        'An extension may delay the start of the daily rest — allowed for a single driver. A two-driver crew may not exceed 30 h.',
      ] },
      { h: 'Daily rest — single driver', d: ['day11', 'day12', 'day9'], li: [
        'Daily rest must be completed within <b>24 h</b> of the end of the previous daily or weekly rest.',
        '<b>Regular</b> — at least <b>11 h</b> in one block → duty (work + breaks) up to <b>13 h</b>.',
        '<b>Split</b> — <b>3 h + 9 h</b> (3 first, then 9), 12 h in total; counts as regular.',
        '<b>Reduced</b> — <b>9 to 11 h</b> → duty up to <b>15 h</b>. At most <b>3 times</b> between two weekly rests, no compensation needed.',
        'Daily rest and reduced weekly rest may be taken in the cab if there is a sleeping place and the vehicle is stationary.',
      ] },
      { h: 'Two-driver crew', d: ['crew'], li: [
        'Within <b>30 h</b> of the end of a daily or weekly rest, each driver must take a new daily rest of at least <b>9 h</b>.',
        'The second driver’s presence is optional during the first hour, after that both must be in the vehicle.',
        'A 45 min break may be taken in the moving vehicle if you are not assisting the driver. Daily rest in a moving vehicle does not count.',
      ] },
      { h: 'Ferry and train', li: [
        'A regular daily rest may be interrupted at most <b>twice</b>, no more than <b>1 h</b> in total (boarding and leaving).',
        'The same applies to a regular weekly rest if the journey lasts <b>8 h or more</b>.',
        'Access to a sleeper cabin or couchette is required.',
      ] },
      { h: 'Weekly rest', d: ['weeks'], li: [
        '<b>Regular</b> — at least <b>45 h</b>, <b>reduced</b> — at least <b>24 h</b>.',
        'A weekly rest must start no later than after <b>six 24-hour periods</b> (6 × 24) from the end of the previous one.',
        'In any 2 consecutive weeks: 2 regular rests, or 1 regular + 1 reduced.',
        'The reduction is compensated in one block attached to another rest of at least 9 h, by the end of the <b>3rd week</b> after it.',
        'International transport: 2 consecutive reduced rests outside the base country are allowed if in any 4 consecutive weeks there are at least 4 weekly rests, at least 2 of them regular. Compensation comes before the next regular rest.',
        '<b>A regular weekly rest (45 h or more) may not be taken in the cab</b> — only in suitable accommodation paid by the employer.',
        'A rest falling in 2 weeks counts towards one of them.',
      ] },
      { h: 'Return home', li: [
        'The employer must organise the driver’s return to the base or home every <b>4 weeks</b> (every <b>3 weeks</b> after 2 consecutive reduced weekly rests).',
        'The truck must return to the company’s country of establishment at least once every <b>8 weeks</b>.',
      ] },
      { h: 'Working time (Directive 2002/15/EC)', li: [
        'Working time (driving + other work) — max <b>60 h</b> a week, on average max <b>48 h</b> over 4 months.',
        'Breaks: 6–9 h of work — at least <b>30 min</b>, over 9 h — at least <b>45 min</b> (parts of at least 15 min). Never work more than 6 h in a row without a break.',
        'With night work — max <b>10 h</b> of working time in 24 h.',
      ] },
      { h: 'Tachograph', li: [
        'At a roadside check the driver must show records for the current day and the previous <b>56 days</b>: driver card, printouts, manual entries.',
        'Border crossing: enter the country at the first suitable stop after the border (a 2nd-generation smart tachograph does it automatically).',
        'Work outside the vehicle (loading, washing, repairs) and time without the card are entered manually.',
        'Never lend your driver card; report a faulty or lost card and keep printouts.',
      ] },
    ],
    note: 'Rules are simplified as a reminder. The tachograph and the Regulation itself prevail; details and fines depend on the country. The app only tracks 13/15 h and reduced rests from the “Start / End shift” buttons.',
  },
};

function renderRules() {
  const R = RT[LANG] || RT.ru;
  const hh = s => s.replace('{h}', ' ' + R.h);
  const bar = id => {
    const segs = RT_DIAG[id];
    return `<figure class="rd"><figcaption>${R.diag[id]}</figcaption><div class="rbar">` +
      segs.map(g => `<span class="sg ${g.k}" style="flex-grow:${g.w}">${hh(g.t)}</span>`).join('') + '</div></figure>';
  };
  const legend = '<div class="rleg">' + Object.keys(R.legend).map(k => `<span><i class="sg ${k}"></i>${R.legend[k]}</span>`).join('') + '</div>';
  $('rulesBody').innerHTML = `<p class="rintro">${R.intro}</p>${legend}` +
    R.s.map((sec, i) => `<details class="rsec"${i === 0 ? ' open' : ''}><summary>${sec.h}</summary>` +
      (sec.d || []).map(bar).join('') + `<ul>${sec.li.map(x => `<li>${x}</li>`).join('')}</ul></details>`).join('') +
    `<p class="rnote">${R.note}</p>`;
}
