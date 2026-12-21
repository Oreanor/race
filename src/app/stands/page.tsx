import type { Metadata } from 'next';
import Link from 'next/link';

// Every stand of the project on one page, with ready links: the place to start looking at a model,
// an effect or a sound without remembering its address and parameters. A new stand goes here too.

export const metadata: Metadata = { title: 'Стенды · Omni Rider' };

type Stand = {
  path: string;
  title: string;
  about: string;
  /** ready addresses: what the link says, and the query after the path */
  links?: [label: string, query: string][];
  /** the parameters, as the stand's own comment lists them */
  params?: string;
};

const groups: { title: string; stands: Stand[] }[] = [
  {
    title: 'Машины',
    stands: [
      {
        path: '/wheel-check', title: 'Колёса всех моделей',
        about: 'Колесо каждой машины рядом, как его строит игра: треугольники и вызовы отрисовки у каждого.',
        links: [['Все', ''], ['С сеткой треугольников', '?wire=1'], ['В профиль', '?view=0:0'], ['Сзади, изнутри', '?view=150:15']],
        params: 'view=аз:угол (градусы) · wire=1 рёбра · cols=6 столбцы · only=golf-mk2,… только эти модели',
      },
      {
        path: '/car-check', title: 'Машина на трёх уровнях',
        about: 'Своя модель (ближе 45 м), средняя (45–140 м) и дальняя, по строке на каждую, с нескольких сторон. Треугольники и вызовы отрисовки у каждой.',
        links: [['Golf', '?model=golf-mk2'], ['С сеткой', '?model=golf-mk2&wire=1'], ['Как с 60 м', '?model=golf-mk2&at=60'], ['Тюдор', '?model=ford-32-tudor'], ['Пожарная', '?model=fire-truck-no5'], ['Автобус', '?model=double-decker']],
        params: 'model=<имя файла без .glb> · views=аз:угол,… · dist=м · at=м (как издали) · wire=1 · levels=near,mid,far · cell=px · decals=1',
      },
      {
        path: '/menu-check', title: 'Меню: карточка машины',
        about: 'Карточка машины и плашка поездки, как в меню перед поездкой, без города и карты: цвет, колёса, полосы. «Move» (M) — таскать плашки и контролы, сдвиги списком для CSS.',
        links: [['Первая', ''], ['Жук', '?car=vw-bug'], ['Мустанг', '?car=mustang-65'], ['Ночь', '?night=1']],
        params: 'car=<id или имя файла модели> · night=1 · bg=#цвет',
      },
      {
        path: '/album-check', title: 'Альбом наклеек (гараж)',
        about: 'Настройки → Гараж: последние страницы комикса, вкладыши как в меню, по 2 в ряд и 5 рядов на странице; машины из гаража вклеены, остальные — пустые рамки с подписями.',
        links: [['Обложка', ''], ['Первый разворот', '?open=1'], ['Всё собрано', '?owned=all&open=2'], ['Пусто', '?owned=none&open=1']],
        params: 'owned=all|none|id,id… · some=N каждая вторая по номеру (без owned, по умолчанию 8) · open=0 обложка, 1–2 развороты',
      },
      {
        path: '/wheels', title: 'Редактор колёс',
        about: 'Вырезка колёс из кузова, их место и стиль для каждой модели. Сохранение пишет public/models/wheels/<модель>.json.',
        links: [['Golf', '?model=golf-mk2'], ['Тюдор', '?model=ford-32-tudor'], ['Нива', '?model=lada-niva'], ['Восьмёрка', '?model=vaz2108']],
        params: 'model=<имя файла без .glb>',
      },
    ],
  },
  {
    title: 'Мехи, звери и самолёт',
    stands: [
      {
        path: '/mech-check', title: 'Шагающий мех',
        about: 'Мех из набора деталей на своей оснастке, с нескольких сторон сразу. Также танки.',
        links: [['Стоит', ''], ['Идёт', '?walk=4&t=2'], ['Залп', '?salvo=1'], ['Ночь', '?night=1'], ['Танк', '?body=tank'], ['Боевой танк', '?body=battle'], ['Hunter', '?body=copter'], ['Hunter в полёте', '?body=copter&legs=0&pitch=0.25&roll=0.2&spin=0.4']],
        params: 'chassis, cabin, arms, shoulders (детали MechSpec) · walk=м/с · t=с · aim=x:y:z · salvo=1 · night=1 · judgment=1 · jets=1&up=1 · body=tank|battle|copter (&pitch=, &roll= рад, &spin=, &legs=0…1) · raw=/models/mech/x.glb (&solo=1, &pieces=1, &only=3,4) · views=orbit:аз:угол[:дист] · cols · sky',
      },
      {
        path: '/mech-walk', title: 'Походка меха',
        about: 'Лаборатория походки шагающего меха.',
      },
      {
        path: '/dino-check', title: 'Ти-рекс',
        about: 'Ти-рекс на своей оснастке, с нескольких сторон.',
        links: [['Стоит', ''], ['Идёт', '?walk=12&t=3'], ['Рёв', '?roar=1'], ['Ночь', '?night=1']],
        params: 'walk=м/с · t=с · roar=1 (stamp=n) · night=1 · views=orbit:аз:угол[:дист] · cols · flag=имя',
      },
      {
        path: '/dino-walk', title: 'Походка динозавра',
        about: 'Та же лаборатория походки, для ти-рекса.',
      },
      {
        path: '/beast-check', title: 'Звери рядом',
        about: 'Ящер, червь, ти-рекс и дракон, по одному или в ряд, приведённые к одной длине.',
        links: [['Ящер', '?beast=lizard'], ['Червь', '?beast=worm'], ['Червь на хвосте', '?beast=worm&rear=1&open=1'], ['Все в ряд', '?beast=lizard,worm,dino,dragon']],
        params: 'beast=lizard|worm|dino|dragon[,…] · fit=м · t=с · rear=0…1 · open=1 · night=1 · views · cols · flag=имя',
      },
      {
        path: '/dragon-check', title: 'Дракон',
        about: 'Дракон в позах из игры, с нескольких сторон.',
        links: [['На дыбах', '?pose=rear'], ['В полёте', '?pose=fly'], ['Зависает', '?pose=hover'], ['Стоит', '?pose=stand']],
        params: 'pose=rear|fly|hover|stand · t=с · views · cols · flag=имя',
      },
      {
        path: '/fire-check', title: 'Огонь дракона',
        about: 'Огненный шар, заряд у пасти, взрыв и столб огня, каждый в своей клетке.',
        links: [['Всё', ''], ['Взрыв со столбом', '?cells=blast'], ['Полный заряд', '?cells=charge&charge=1']],
        params: 'cells=ball,charge,burst,pillar,blast (имя:фаза) · burst=0…1 · pillar=мс · charge=0…1 · view=аз:угол · zoom · sky · freeze=1',
      },
      {
        path: '/fighter-check', title: 'Истребитель',
        about: 'Самолёт на земле, с нескольких сторон: шасси, пламя двигателей, залп ракет.',
        links: [['Виды', '?views=side,top,quarter'], ['Шасси убрано', '?gear=0'], ['Форсаж', '?thrust=0.6&sky=%235b7f95'], ['Залп', '?salvo=0.6&sky=%235b7f95']],
        params: 'views=side,left,top,bottom,front,back,orbit:аз:угол · cols · color · accent · gear=0…1 · sky · thrust · salvo=с · rocket=ours|theirs · flag · global=имя:{json}',
      },
    ],
  },
  {
    title: 'Мир',
    stands: [
      {
        path: '/ripple-check', title: 'Преломление на воде',
        about: 'Круги и след на воде гнут картинку под собой: клетчатая «вода» через последний проход игры.',
        links: [['Свежие круги', '?age=0.1'], ['Без преломления', '?off=1'], ['Сверху', '?view=180:70:16']],
        params: 'view=аз:угол:дальность · age=0…1 · off=1',
      },
      {
        path: '/flora', title: 'Деревья',
        about: 'Все формы растений на одной лужайке: вблизи, на длину улицы и издали.',
        links: [['Лето', '?season=1'], ['Осень', '?season=2'], ['Зима', '?season=3']],
        params: 'm=<форма> одна форма · season=0…3 весна…зима · мышью — осмотреться',
      },
      {
        path: '/cloud-check', title: 'Облака',
        about: 'Одно небо без города: облачность, место, время суток. Зажатая T гонит часы, как в игре.',
        links: [['Случайные', ''], ['Днём', '?clouds=0.4'], ['Закат', '?clouds=0.5&time=evening'], ['Ночь', '?clouds=0.4&time=night'], ['Только верхний слой', '?low=0&high=0.6&heaps=0']],
        params: 'at=<долгота,широта> · time=day|morning|evening|night|12:30 · clouds=0…1 (или low, high) · heaps=0 без кучевых · look=<азимут:высота> · run=<во сколько раз быстрее> · clock=<сдвиг, с> · slots=1 сами картинки',
      },
      {
        path: '/landmarks', title: 'Достопримечательности',
        about: 'Модели на открытой лужайке, рядом человек, машина и шестиэтажный дом для масштаба.',
        links: [['Эйфелева башня', '?id=eiffel_tower'], ['Кремль', '?id=moscow_kremlin'], ['Колизей', '?id=colosseum'], ['Статуя Свободы', '?id=statue_of_liberty'], ['Саграда Фамилия', '?id=sagrada_familia']],
        params: 'id=<памятник> · lod=0|1|2 · view=front|back|left|right|34|top|human|under|far',
      },
      {
        path: '/landmark-photo-check', title: 'Памятник на настоящей карте',
        about: 'Памятник на своём месте на карте с рельефом, с камеры как на фото.',
        links: [['Останкино', '?id=ostankino_tower'], ['Родина-мать', '?id=the_motherland_calls'], ['Христос-Искупитель', '?id=christ_the_redeemer']],
        params: 'id=<памятник> · zoom · pitch · bearing · elevation=м · east=м · north=м',
      },
      {
        path: '/stadium-check', title: 'Стадионы',
        about: 'Трибуны стадионов на настоящей карте: большие чаши, отдельные трибуны и маленькие поля. Мышь поворачивает, колесо приближает.',
        links: [['Локомотив', ''], ['Лужники', '?at=37.5537,55.7158'], ['Коимбра', '?at=-8.4075,40.2036'], ['Малый стадион', '?at=37.5467,55.7178&zoom=18']],
        params: 'at=долгота,широта · zoom · pitch · bearing · up=м · time=day|morning|evening|night',
      },
    ],
  },
  {
    title: 'Интро',
    stands: [
      { path: '/intro-3d', title: 'Интро', about: 'Интро-ролик целиком, как в игре.' },
      { path: '/intro-final', title: 'Финальный кадр интро', about: 'Редактор последнего кадра ролика: расстановка техники и камера, ссылка и JSON с ними.' },
    ],
  },
  {
    title: 'Звук',
    stands: [
      { path: '/radio', title: 'Полицейская рация', about: 'Лаборатория переговоров полицейской рации.' },
      { path: '/voices', title: 'Голоса', about: 'Лаборатория голосов роботов, вертолёта и дракона. Настройка сохраняется в браузере, и игра говорит ею.', links: [['Мех', '?voice=mech'], ['Танк', '?voice=tank'], ['Hunter', '?voice=hunter'], ['Дракон', '?voice=dragon']] },
    ],
  },
];

const linkStyle = { color: '#1f5fa8', textDecoration: 'none' };

export default function Page() {
  return (
    <main style={{ maxWidth: 980, margin: '0 auto', padding: '28px 20px 60px', font: '15px/1.45 system-ui, sans-serif', color: '#1d2329', background: '#f6f7f9', minHeight: '100vh', height: 'auto', overflow: 'visible' }}>
      <h1 style={{ margin: '0 0 4px', fontSize: 26 }}>Стенды</h1>
      <p style={{ margin: '0 0 24px', color: '#5b6570' }}>
        Страницы для осмотра моделей, эффектов и звуков без игры. <Link href="/" style={linkStyle}>В игру</Link>
      </p>
      {groups.map(group => (
        <section key={group.title} style={{ marginBottom: 28 }}>
          <h2 style={{ fontSize: 18, margin: '0 0 10px', color: '#3b4550' }}>{group.title}</h2>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 12 }}>
            {group.stands.map(stand => (
              <article key={stand.path} style={{ background: '#fff', border: '1px solid #dde2e7', borderRadius: 10, padding: '12px 14px' }}>
                <a href={stand.path} style={{ ...linkStyle, fontWeight: 600, fontSize: 16 }}>{stand.title}</a>
                <code style={{ marginLeft: 8, color: '#7a838c', fontSize: 12 }}>{stand.path}</code>
                <p style={{ margin: '6px 0 8px', color: '#3f4952' }}>{stand.about}</p>
                {stand.links && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 12px', marginBottom: stand.params ? 8 : 0 }}>
                    {stand.links.map(([label, query]) => (
                      <a key={label} href={stand.path + query} style={linkStyle}>{label}</a>
                    ))}
                  </div>
                )}
                {stand.params && (
                  <details>
                    <summary style={{ cursor: 'pointer', color: '#7a838c', fontSize: 13 }}>Параметры</summary>
                    <p style={{ margin: '6px 0 0', fontSize: 13, color: '#5b6570' }}>{stand.params}</p>
                  </details>
                )}
              </article>
            ))}
          </div>
        </section>
      ))}
    </main>
  );
}
