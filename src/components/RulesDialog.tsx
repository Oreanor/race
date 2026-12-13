'use client';
import { useEffect, type ReactNode } from 'react';
import { cars, carPrice, compareFleet, isShopCar, isStealOnly, STARTING_CASH, vehicleName, type Car } from '@/config/vehicle.config';
import { FIGHTER_ID } from '@/game/Fighter';
import { LIZARD_ID, SPIDER_ID } from '@/game/Spider';
import { SAUCER_ID, TIME_MACHINE_ID } from '@/game/Saucer';
import { DINO_ID, DRAGON_ID, MECH_ID, TANK_ID, BATTLE_TANK_ID, WORM_ID } from '@/game/mech/MechSpec';
import {
  RACE_FEE, RACE_PRIZE, ARENA_FEE, ARENA_PRIZE, LOAN_LIMIT, LOAN_RATE, CASH_BUNDLE, IMPOUND_REWARD,
  FIRE_WINDOW_COIN, AMBULANCE_VICTIM_COIN, TAXI_PER_KM, BUS_FARE_MIN, BUS_FARE_MAX, BUS_PER_PERSON_KM,
  HAULER_ID, FIRE_TRUCK_ID, AMBULANCE_ID, TAXI_ID, BUS_ID, BATMOBILE_ID, POLICE_IDS, UNARMED_IDS,
} from '@/game/tuning';
import { COLLECT_REWARD, COLLECT_BOXES } from '@/game/Errands';
import { FUEL_PRICE, REPAIR_PRICE, EVACUATION_COST } from '@/game/Fuel';
import { BATTLE_PAY_MAX, BATTLE_PAY_MIN } from '@/game/events/Battle';
import { INVASION_PRIZE } from '@/game/events/Invasion';
import { FUTURE_PRIZE, TANKS_PRIZE } from '@/game/events/RaiderInvasion';
import { formatNumber, getLang, t } from '@/i18n';
import { useLang } from '@/i18n/react';
import { Price } from './Price';

/**
 * Settings → How to play: what the game is, how money is made and spent, the places
 * on the map and every car with its numbers. Sums come from the game's own constants,
 * so the page never drifts from what the game really charges and pays.
 */

type Lang = 'en' | 'ru' | 'pt';
type Copy = {
  intro: ReactNode[];
  sections: { title: string; items: ReactNode[] }[];
  table: { title: string; car: string; price: string; hp: string; top: string; accel: string; engine: string; special: string; note: string; reward: string; steal: string };
  special: Record<string, string>;
  guns: string;
};

const P = (n: number) => <Price value={n} />;
const pct = Math.round(LOAN_RATE * 100);

function copy(lang: Lang): Copy {
  if (lang === 'ru') return {
    intro: [
      <>Это открытый мир размером с планету: <b>любой город Земли</b> — настоящие улицы, дома, рельеф, реки и мосты — и в нём можно ездить на самых крутых машинах, от «жука» до LaFerrari.</>,
      <>Можно просто кататься и любоваться: менять время суток и сезон, архитектуру, летать между городами. А можно брать миссии, зарабатывать монеты и покупать новые машины в гараж. На старте у вас {P(STARTING_CASH)}.</>,
    ],
    sections: [
      { title: 'Миссии', items: [
        <>На карте висят метки миссий, доступных вашей машине. Подъедьте к метке — и миссия начнётся. Стрелки на краю экрана показывают, где ближайшая миссия каждого вида.</>,
        <><b>Гонка</b>: взнос {P(RACE_FEE)}, извилистый курс ~5 км, пять чекпоинтов и финиш, три соперника, 10 минут. Первым — {P(RACE_PRIZE)}.</>,
        <><b>Арена</b>: взнос {P(ARENA_FEE)}, уничтожить три вооружённые машины. Победа — {P(ARENA_PRIZE)}. Только на машине с оружием.</>,
        <><b>Доставка</b>: отвезти посылку по адресу в 1–2,5 км — от 1 300 до 2 850 монет, чем дальше, тем больше.</>,
        <><b>Коробки</b>: {COLLECT_BOXES} коробок в радиусе 2 км, собрать все наездом — {P(COLLECT_REWARD)}.</>,
        <><b>Вторжение</b> (мех или танк): тарелка над городом, огромный динозавр, десять пауков или десять ящериц. Победа — {P(INVASION_PRIZE)}, а побеждённая техника переходит к вам в гараж.</>,
        <><b>Гости из будущего</b> открываются, когда в гараже появляется истребитель или боевой танк. Начать бой можно на истребителе, боевом танке, тарелке или Бэтмобиле. Победите четыре меха и три тяжёлых танка, чтобы получить {P(FUTURE_PRIZE)}, меха и тяжёлый танк.</>,
        <><b>Колонна танков</b> (истребитель): пять боевых танков в городе, разбить их с воздуха. Победа — {P(TANKS_PRIZE)}, а в первый раз ещё и боевой танк в гараж.</>,
        <><b>Бой</b> (истребитель, мехи, танк, тарелка, звери): синие против красных зверей. Платят {P(BATTLE_PAY_MIN)}–{P(BATTLE_PAY_MAX)} — чем сильнее красные, тем больше.</>,
        <>Особые машины получают свою работу: такси, автобус, скорая, пожарная, эвакуатор, полиция — см. таблицу ниже.</>,
      ] },
      { title: 'Места на карте', items: [
        <><b>Заправка</b>: топливо по {FUEL_PRICE} монете за литр, бак тратится по реальному расходу машины, нитро (Space) жжёт больше. Кончилось — эвакуатор (<b>E</b>) довезёт до ближайшей заправки и зальёт бак за {P(EVACUATION_COST)}.</>,
        <><b>Автосервис</b>: ремонт — {REPAIR_PRICE} монета за единицу прочности, можно чинить частично.</>,
        <><b>Автосалон</b>: обычные машины и грузовики за монеты, пересесть на любую из гаража. Служебные (полиция, такси, автобус, скорая, пожарная, эвакуатор), самолёты, танки, мехи, звери и тарелка не продаются — их угоняют или дают за миссии. <b>C</b> / <b>Shift+C</b> — следующая / предыдущая машина из гаража прямо на ходу.</>,
        <><b>Банк</b>: кредит до {P(LOAN_LIMIT)} под {pct}% без срока, один за раз. А можно и ограбить: стрелять по банку 3 секунды — пачки по {P(CASH_BUNDLE)}, и за вами полиция. Оторваться от каждой машины на 2 км — деньги ваши; поймают — штраф 18–25 тыс. плюс украденное.</>,
        <><b>Аэропорт, порт, вокзал</b>: перелёт, рейс или поезд в другой город мира, цена зависит от расстояния (поезд дешевле самолёта).</>,
        <><b>Военная база</b>: на военных территориях города стоят группами боевые танки, а на больших — ещё и истребители. Подъедьте вплотную и нажмите <b>H</b> — угон, как и любой другой (см. ниже).</>,
        <><b>Больница, полиция</b>: туда везут пострадавших и эвакуированные машины; там же вы очнётесь, если машину разбили.</>,
      ] },
      { title: 'Ещё', items: [
        <><b>H</b> — угнать припаркованную машину рядом (и служебную, и танк или самолёт с военной базы). После угона сразу начинается погоня. Чем медленнее угнанная машина по сравнению с патрульной, тем дальше появляется первый патруль. Оторвитесь от каждой машины на 2 км. Если поймают, выпишут штраф. После погони можно оставить машину в гараже или сбыть на чёрном рынке за четверть цены и вернуться в свою. Если такая уже есть в гараже, её можно только сбыть.</>,
        <><b>Space</b> — нитро, пока держите: тратит полоску под спидометром (полной хватает на 10 секунд); отпустили — она сама набирается, с нуля за 20 секунд.</>,
        <>Управление: <b>K</b> открывает схему клавиш. <b>W</b> — газ, <b>S</b> на ходу тормозит до остановки, отпусти и нажми снова — задний ход, <b>A/D</b> — руль (двойное нажатие в воздухе — бочка). <b>Shift</b> — ручник и занос, а стоя с газом крутит мотор: отпусти Shift — старт с места. <b>R</b> — камера за машину, стрелки крутят и приближают обзор, курсор у верхнего края смотрит вверх, двойной клик по компасу ставит север сверху. Колесо мыши — дальность камеры, зажатое колёсико — осмотреться. В меню <b>W</b> — поехать, <b>C</b> — другая машина.</>,
        <><b>J</b> — трамплин (держать — растёт, отпустить — поставить), <b>T</b> — время суток (Shift+T — сезон), <b>Y</b> — стиль архитектуры, <b>M</b> — карта, клик ставит цель. <b>Tab</b> — цели ракет, <b>L</b> — фары, <b>G</b> — сигнал, <b>F</b> — мигалки, <b>X</b> — оружие меха и приём дракона. <b>Esc</b> — настройки.</>,
        <>Онлайн вы ездите в одном мире с другими игроками; <b>Enter</b> — чат. Трафик мирный, но если по нему стрелять или таранить, он может разозлиться.</>,
        <>Деньги, гараж и прогресс сохраняются. «Начать заново» в настройках стирает всё.</>,
      ] },
    ],
    table: { title: 'Машины', car: 'Машина', price: 'Цена', hp: 'HP', top: 'Макс.', accel: '0–100', engine: 'Двиг.', special: 'Особенность', note: 'Скорость в км/ч, разгон в секундах. HP — прочность: у дорогих машин больше.', reward: 'за миссию', steal: 'угон' },
    special: {
      [HAULER_ID]: 'Эвакуатор: трос (ЛКМ) цепляет машины, задания «забрать на штрафстоянку» — +' + formatNumber(IMPOUND_REWARD),
      [FIRE_TRUCK_ID]: 'Брандспойт; тушить пожары — +' + FIRE_WINDOW_COIN + ' за окно',
      [AMBULANCE_ID]: 'Пострадавших в больницу — +' + formatNumber(AMBULANCE_VICTIM_COIN) + ' за каждого',
      [TAXI_ID]: 'Пассажиры — +' + TAXI_PER_KM + ' за км',
      [BUS_ID]: `Остановки (+${BUS_FARE_MIN}…${BUS_FARE_MAX}) и экскурсии (+${BUS_PER_PERSON_KM} за человеко-км)`,
      [BATMOBILE_ID]: 'Оружие, охота за разыскиваемыми, трос (ПКМ)',
      [FIGHTER_ID]: 'W — тяга и взлёт выше 200 км/ч. Мышь — курс и высота, A/D — поворот с креном, S — торможение. AA/DD — бочка (попадания не берут, стрелять можно), SS — разворот на 180°, WW — петля. Быстро нажми W, затем S для «Кобры» или S, затем W для «Колокола». Во время «Кобры» и «Колокола» самолёт неуязвим для атак и оружие отключено; во время петли и разворота оружие тоже молчит. Для «Колокола» нужен запас высоты до потолка. Жёсткая посадка на сушу разбивает самолёт. ЛКМ — пулемёт. Одиночная ПКМ — одна ракета, двойная — залп из четырёх. Три быстрых нажатия ПКМ дают два залпа подряд, затем начинается перезарядка.',
      [MECH_ID]: 'Шагает (WASD), Shift+A/D — шаг вбок, кабина за курсором. ЛКМ — лазеры, огонь или вода (смена — X). ПКМ — ракеты, двойной ПКМ — залп, удерживай ПКМ — защитное поле (тратит форсаж). Space — ранец.',
      [SPIDER_ID]: 'WASD — ходьба, Shift+A/D — шаг вбок. W у фасада — подъём, S — спуск по стене. Пробел — прыжок, со стены — отрыв. ЛКМ — два лазера, ПКМ — паутина.',
      [LIZARD_ID]: 'WASD — бег, лазание и управление в прыжке. Shift+A/D — шаг вбок. Пробел — прыжок или отрыв от стены. ЛКМ — огненные шары. ПКМ — мина на земле или на стене (до 10), двойное ПКМ — подрыв всех; через минуту мина взрывается сама.',
      [SAUCER_ID]: 'WASD — движение. Удерживай Space для подъёма, отпусти для зависания, удерживай снова для снижения. Удерживай ЛКМ — луч поднимает машину под тарелкой: дотянул до НЛО — машина твоя, деньги как за угон; отпустил раньше — машина падает. Зверей, мехов и танки луч не поднимает. ПКМ — шаровая молния. Удерживай Shift — невидимость: тратит полоску нитро, пока держишь.',
      [TIME_MACHINE_ID]: 'Удерживай пробел для взлёта на соплах, отпусти для зависания. Следующее удержание пробела или Shift снижает машину. W/S — тяга вперёд и назад, A/D — поворот. В воздухе до 160 км/ч. Полёт сам тратит полоску нитро (полной хватает на 20 секунд) и не набирает её, пока не сядешь; без нитро не взлететь.',
      [TANK_ID]: 'WASD — гусеничный ход, A/D поворачивают даже на месте. ЛКМ — импульсные лазеры (поджигают окна), ПКМ — ракета, двойное ПКМ — залп.',
      [BATTLE_TANK_ID]: 'WASD — гусеничный ход, A/D поворачивают даже на месте. Башня следует за прицелом. ЛКМ — выстрел снарядом из пушки, ПКМ — пулемёт на башне (стреляет, пока держишь).',
      [WORM_ID]: 'W — ползёт с одной скоростью, A/D — поворот (без W ползёт медленнее). S — встаёт на хвост, пока держишь, и плюётся шарами навесом; ЛКМ стоя на хвосте — с рёвом бьёт пастью оземь куда-то перед собой. ЛКМ — вгрызается в землю и уходит под неё: под землёй он виден контуром сквозь дома, а кольцо прицела показывает, где он вынырнет — ещё раз ЛКМ, и он выходит наружу (не в доме и не в реке), кусая всё над дырой. S под землёй — высовывается наполовину с рёвом, раскрыв челюсти: тогда ПКМ плюётся огненными шарами навесом, ЛКМ — ныряет дугой обратно в землю впереди, W вытаскивает его наружу целиком, а S ещё раз — прячет обратно под землю. ПКМ — огненные шары в прицел, удерживай для очереди. Под землёй его не достать — только когда он высунулся.',
      [DRAGON_ID]: 'A/D — поворот, S — шаг назад; W — разбег: шаги всё быстрее и шире, переходит в галоп и взлетает. ЛКМ — укус ближней головой, удерживай ЛКМ — огонь из трёх пастей. ПКМ — удар хвостом в сторону прицела с разворотом (не чаще раза в 0,65 с). Удерживай ПКМ секунду — приём, который выбирает X: встать на дыбы и с рыком пускать по четыре огненных шара в секунду из каждой пасти, или огненная спираль на месте. В воздухе: W/S — быстрее/медленнее, пробел — вверх, Shift — вниз, сбрось скорость кнопкой S — сядет. ЛКМ — три огненных шара веером; удерживай ЛКМ — шары растут у пастей до тройного размера, отпусти — летят в прицел: огромный взрыв и столб огня на пару секунд; ПКМ — удар хвостом под себя.',
      [DINO_ID]: 'WASD — ходьба, Shift+A/D — шаг вбок, пробел — высокий прыжок. ЛКМ — огонь из пасти, двойное ЛКМ — рёв с огнём и лазерами. Удерживай ПКМ для серии лазерных импульсов из глаз (поджигают окна), двойное ПКМ — залп обеих ракетниц.',
      police: 'Мигалки (F), охота за разыскиваемыми',
    },
    guns: 'Оружие',
  };
  if (lang === 'pt') return {
    intro: [
      <>Um mundo aberto do tamanho do planeta: <b>qualquer cidade da Terra</b> — ruas, casas, relevo, rios e pontes reais — para conduzir os carros mais incríveis, do Carocha ao LaFerrari.</>,
      <>Pode só passear e apreciar: mudar a hora e a estação, a arquitetura, voar entre cidades. Ou fazer missões, ganhar moedas e comprar carros novos para a garagem. Começa com {P(STARTING_CASH)}.</>,
    ],
    sections: [
      { title: 'Missões', items: [
        <>No mapa ficam as marcas das missões que o seu veículo pode fazer. Chegue à marca e a missão começa. As setas na borda do ecrã mostram a missão mais próxima de cada tipo.</>,
        <><b>Corrida</b>: inscrição {P(RACE_FEE)}, ~5 km sinuosos, cinco pontos de controlo e a meta, três rivais, 10 minutos. Em primeiro — {P(RACE_PRIZE)}.</>,
        <><b>Arena</b>: inscrição {P(ARENA_FEE)}, destruir três carros armados. Vitória — {P(ARENA_PRIZE)}. Só com um carro armado.</>,
        <><b>Entrega</b>: levar um pacote a uma morada a 1–2,5 km — 1 300 a 2 850 moedas, quanto mais longe, mais.</>,
        <><b>Caixas</b>: {COLLECT_BOXES} caixas num raio de 2 km, apanhe todas — {P(COLLECT_REWARD)}.</>,
        <><b>Invasão</b> (robô ou tanque): um disco voador, um dinossauro gigante, dez aranhas ou dez lagartos. Vitória — {P(INVASION_PRIZE)}, e o veículo derrotado vai para a sua garagem.</>,
        <><b>Visitantes do Futuro</b> fica disponível quando há um caça ou um tanque de combate na garagem. Pode começar a missão com um caça, um tanque de combate, um disco voador ou o Batmóvel. Derrote quatro robôs de combate e três tanques pesados para ganhar {P(FUTURE_PRIZE)}, um robô e um tanque pesado.</>,
        <><b>Coluna de tanques</b> (caça): cinco tanques de combate na cidade, destrua-os do ar. Vitória — {P(TANKS_PRIZE)}, e da primeira vez um tanque de combate na garagem.</>,
        <><b>Batalha</b> (caça, robôs, tanque, disco, feras): azuis contra feras vermelhas. Paga {P(BATTLE_PAY_MIN)}–{P(BATTLE_PAY_MAX)} — quanto mais fortes os vermelhos, mais.</>,
        <>Os carros especiais têm o seu trabalho: táxi, autocarro, ambulância, bombeiros, reboque, polícia — veja a tabela.</>,
      ] },
      { title: 'Lugares no mapa', items: [
        <><b>Posto de combustível</b>: {FUEL_PRICE} moeda por litro, o consumo é o real do carro, o nitro (Space) gasta mais. Sem combustível — o reboque (<b>E</b>) leva-o ao posto mais próximo e enche o depósito por {P(EVACUATION_COST)}.</>,
        <><b>Oficina</b>: reparação a {REPAIR_PRICE} moeda por ponto, também parcial.</>,
        <><b>Stand</b>: carros comuns e camiões por moedas, ou trocar para outro da garagem. Os de serviço (polícia, táxi, autocarro, ambulância, bombeiros, reboque), aviões, tanques, robôs, feras e o disco não estão à venda — roubam-se ou ganham-se em missões. <b>C</b> / <b>Shift+C</b> — o próximo / anterior carro da garagem a andar.</>,
        <><b>Banco</b>: empréstimo até {P(LOAN_LIMIT)} a {pct}%, sem prazo, um de cada vez. Ou assalte-o: dispare 3 segundos — maços de {P(CASH_BUNDLE)} e a polícia atrás. Fuja 2 km de cada carro e o dinheiro é seu; apanhado — multa de 18–25 mil mais o roubado.</>,
        <><b>Aeroporto, porto, estação</b>: avião, barco ou comboio para outra cidade do mundo; o preço depende da distância.</>,
        <><b>Base militar</b>: nas zonas militares da cidade há tanques de combate em grupo, e nas grandes também caças. Encoste-se a um e carregue em <b>H</b> — um roubo como outro qualquer (ver abaixo).</>,
        <><b>Hospital, polícia</b>: para lá vão os feridos e os carros rebocados; e é lá que acorda se o carro for destruído.</>,
      ] },
      { title: 'Mais', items: [
        <><b>H</b> — roubar um carro estacionado ao lado (também um de serviço, ou um tanque ou caça de uma base militar). A perseguição começa logo após o roubo. Quanto mais lento for o veículo roubado em relação ao da polícia, mais longe aparece a primeira patrulha. Afaste-se 2 km de cada carro da polícia. Se for apanhado, paga uma multa. Depois de escapar, pode guardar o veículo na garagem ou vendê-lo no mercado negro por um quarto do preço e voltar ao seu carro. Se já tiver um igual, só o pode vender.</>,
        <><b>Space</b> — nitro enquanto segurar: gasta a barra sob o velocímetro (cheia dura 10 segundos); ao soltar, enche sozinha, do zero em 20 segundos.</>,
        <>Controlos: <b>K</b> abre o mapa das teclas. <b>W</b> acelera, <b>S</b> em andamento trava até parar, solta e carrega outra vez para a marcha atrás, <b>A/D</b> vira (duas vezes no ar faz um tonel). <b>Shift</b> é o travão de mão e a derrapagem; parado, acelerar com Shift sobe as rotações e soltar o Shift arranca. <b>R</b> repõe a câmara atrás do carro, as setas rodam e aproximam a vista, o cursor no topo do ecrã olha para cima, e um duplo clique na bússola põe o norte para cima. A roda do rato muda a distância, a roda premida olha à volta. No menu, <b>W</b> parte e <b>C</b> muda de carro.</>,
        <><b>J</b> — rampa (segure para crescer, solte para pôr), <b>T</b> — hora do dia (Shift+T — estação), <b>Y</b> — estilo de arquitetura, <b>M</b> — mapa, clique para marcar o destino. <b>Tab</b> — alvos dos mísseis, <b>L</b> — faróis, <b>G</b> — buzina, <b>F</b> — luzes da polícia, <b>X</b> — arma do robô e o golpe do dragão. <b>Esc</b> — definições.</>,
        <>Online conduz no mesmo mundo que outros jogadores; <b>Enter</b> — chat. O trânsito é calmo, mas se disparar ou bater nele pode zangar-se.</>,
        <>Dinheiro, garagem e progresso ficam guardados. «Recomeçar» nas definições apaga tudo.</>,
      ] },
    ],
    table: { title: 'Carros', car: 'Carro', price: 'Preço', hp: 'HP', top: 'Máx.', accel: '0–100', engine: 'Motor', special: 'Especial', note: 'Velocidade em km/h, aceleração em segundos. HP é a resistência: os carros mais caros aguentam mais.', reward: 'missão', steal: 'roubo' },
    special: {
      [HAULER_ID]: 'Reboque: cabo (LMB) prende carros, trabalhos de apreensão — +' + formatNumber(IMPOUND_REWARD),
      [FIRE_TRUCK_ID]: 'Mangueira; apagar incêndios — +' + FIRE_WINDOW_COIN + ' por janela',
      [AMBULANCE_ID]: 'Feridos ao hospital — +' + formatNumber(AMBULANCE_VICTIM_COIN) + ' cada',
      [TAXI_ID]: 'Passageiros — +' + TAXI_PER_KM + ' por km',
      [BUS_ID]: `Paragens (+${BUS_FARE_MIN}…${BUS_FARE_MAX}) e excursões (+${BUS_PER_PERSON_KM} por pessoa·km)`,
      [BATMOBILE_ID]: 'Armas, caça aos procurados, cabo (RMB)',
      [FIGHTER_ID]: 'W acelera e descola acima dos 200 km/h. Rato controla o voo, A/D vira e S trava. AA/DD faz um tonneau (os tiros não acertam e pode disparar), SS inverte o rumo e WW faz um looping. Prime rapidamente W e depois S para a Cobra ou S e depois W para o Sino. Durante a Cobra e o Sino o avião é invulnerável a ataques e as armas ficam desativadas; durante o looping e a inversão as armas também se calam. O Sino exige espaço para subir. Uma aterragem dura em terra destroça o avião. O botão esquerdo dispara a metralhadora. Um clique com o botão direito lança um foguete, dois cliques lançam uma salva de quatro. Três cliques rápidos lançam duas salvas seguidas e iniciam a recarga.',
      [MECH_ID]: 'Anda (WASD), Shift+A/D para andar de lado, a cabine segue o cursor. LMB dispara lasers, fogo ou água (X alterna). RMB lança foguetes, duplo RMB lança uma salva, mantém RMB para o escudo (gasta o nitro). Space aciona os jatos.',
      [SPIDER_ID]: 'WASD para andar, Shift+A/D para andar de lado. W junto a uma fachada sobe, S desce pela parede. Espaço salta, e na parede solta. LMB dispara os dois lasers e RMB lança a teia.',
      [LIZARD_ID]: 'WASD para correr, escalar e dirigir no ar. Shift+A/D para andar de lado. Espaço salta ou solta da parede. LMB cospe bolas de fogo. RMB deixa uma mina no chão ou na parede (até 10), duplo RMB rebenta todas; ao fim de um minuto rebentam sozinhas.',
      [SAUCER_ID]: 'WASD para mover. Mantém Space para subir, solta para pairar e mantém de novo para descer. Mantém LMB: o raio levanta o carro por baixo do disco — se chegar ao disco, é teu e pagam como por um roubo; solta antes e o carro cai. Feras, robôs e tanques são pesados demais. RMB lança um raio globular. Mantém Shift para ficar invisível: gasta a barra de nitro enquanto seguras.',
      [TIME_MACHINE_ID]: 'Mantém Espaço para descolar e solta para pairar. Mantém Espaço novamente ou Shift para descer. W/S controla a propulsão e A/D vira. Até 160 km/h no ar. O voo gasta a barra de nitro por si (cheia dura 20 segundos) e não a enche até aterrar; sem nitro não descola.',
      [TANK_ID]: 'WASD para conduzir sobre lagartas. LMB dispara lasers (incendeiam janelas), RMB lança um foguete e duplo RMB dispara uma salva.',
      [BATTLE_TANK_ID]: 'WASD para conduzir sobre lagartas; a torre segue a mira. LMB dispara um projétil do canhão, RMB a metralhadora da torre (dispara enquanto mantido).',
      [WORM_ID]: 'W rasteja a um ritmo, A/D vira (sem W rasteja devagar). S ergue-o sobre a cauda enquanto o seguras, e aí cospe bolas de fogo em arco; LMB sobre a cauda — com um rugido, bate com as mandíbulas no chão algures à frente. LMB morde o chão e mergulha: debaixo da terra vês-lhe o contorno através das casas, e um anel de mira mostra onde vai sair — LMB outra vez e rompe cá fora (não dentro de uma casa nem num rio), mordendo o que estiver sobre o buraco. S debaixo da terra fá-lo sair até meio, a rugir de mandíbulas abertas: aí o RMB cospe bolas de fogo em arco, o LMB mergulha num arco de volta para a terra à frente, o W puxa-o cá para fora de vez e o S outra vez esconde-o de novo debaixo da terra. RMB cospe bolas de fogo para a mira, mantém para uma rajada. Debaixo da terra nada o atinge — só quando espreita cá fora.',
      [DRAGON_ID]: 'A/D para virar, S recua; W arranca a correr, passos cada vez mais rápidos e largos, passa a galope e levanta voo. LMB morde com a cabeça mais próxima, mantém LMB para cuspir fogo pelas três bocas. RMB dá uma chicotada com a cauda para o lado da mira, rodando (no máximo uma a cada 0,65 s). Mantém RMB um segundo para o golpe que o X escolhe: empinar-se a rugir e disparar quatro bolas de fogo por segundo de cada boca, ou a espiral de fogo no lugar. No ar: W/S mais rápido/mais devagar, Espaço sobe, Shift desce, abranda com S para aterrar. LMB lança três bolas de fogo em leque; mantém LMB e elas crescem nas bocas até ao triplo do tamanho, solta e voam para a mira: uma explosão enorme e uma coluna de fogo durante uns segundos; RMB bate com a cauda por baixo.',
      [DINO_ID]: 'WASD para andar, Shift+A/D para andar de lado, Espaço para saltar. LMB cospe fogo, duplo LMB ruge. RMB dispara lasers pelos olhos (incendeiam janelas), duplo RMB dispara uma salva das duas baterias de foguetes.',
      police: 'Luzes (F), caça aos procurados',
    },
    guns: 'Armas',
  };
  return {
    intro: [
      <>An open world the size of the planet: <b>any city on Earth</b> — real streets, houses, hills, rivers and bridges — to drive in the coolest cars, from a Beetle to a LaFerrari.</>,
      <>You can just cruise and take it in: change the time of day and the season, the architecture, fly between cities. Or take missions, earn coins and buy new cars for your garage. You start with {P(STARTING_CASH)}.</>,
    ],
    sections: [
      { title: 'Missions', items: [
        <>The map shows markers for the missions your vehicle can take. Drive up to one and it starts. Arrows at the screen edge point to the nearest mission of each kind.</>,
        <><b>Race</b>: entry {P(RACE_FEE)}, a winding ~5 km course, five checkpoints then the finish, three rivals, 10 minutes. Win — {P(RACE_PRIZE)}.</>,
        <><b>Arena</b>: entry {P(ARENA_FEE)}, destroy three armed cars. Win — {P(ARENA_PRIZE)}. Armed cars only.</>,
        <><b>Delivery</b>: take a parcel to an address 1–2.5 km away — 1,300 to 2,850 coins, the farther the more.</>,
        <><b>Boxes</b>: {COLLECT_BOXES} boxes within 2 km, drive over them all — {P(COLLECT_REWARD)}.</>,
        <><b>Invasion</b> (mech or tank): a saucer over the city, a giant dinosaur, ten spiders or ten lizards. Win — {P(INVASION_PRIZE)}, and the vehicle you beat joins your garage.</>,
        <><b>Visitors from the Future</b> unlocks when you have a fighter or a battle tank in your garage. You can start the fight in a fighter, battle tank, saucer or Batmobile. Defeat four combat mechs and three heavy tanks to win {P(FUTURE_PRIZE)}, a mech and a heavy tank.</>,
        <><b>Tank Column</b> (fighter): five battle tanks in the city, break them up from the air. Win — {P(TANKS_PRIZE)}, and the first time a battle tank for your garage.</>,
        <><b>Battle</b> (fighter, mechs, tank, saucer, beasts): blue against red beasts. Pays {P(BATTLE_PAY_MIN)}–{P(BATTLE_PAY_MAX)} — the stronger the red side, the more.</>,
        <>Special cars get their own jobs: taxi, bus, ambulance, fire truck, tow truck, police — see the table.</>,
      ] },
      { title: 'Places on the map', items: [
        <><b>Fuel station</b>: {FUEL_PRICE} coin per litre; the tank drains at the car's real consumption, the nitro (Space) burns more. Run dry — the tow truck (<b>E</b>) takes you to the nearest station and fills up for {P(EVACUATION_COST)}.</>,
        <><b>Car service</b>: repairs at {REPAIR_PRICE} coin per point, partial repairs too.</>,
        <><b>Dealership</b>: ordinary cars and trucks for coins, or switch to any car in your garage. Service cars (police, taxi, bus, ambulance, fire truck, tow truck), planes, tanks, mechs, beasts and the saucer are not for sale — steal them or win them in missions. <b>C</b> / <b>Shift+C</b> — the next / previous garage car on the go.</>,
        <><b>Bank</b>: a loan up to {P(LOAN_LIMIT)} at {pct}%, no term, one at a time. Or rob it: fire at it for 3 seconds — bundles of {P(CASH_BUNDLE)} and the police on you. Get 2 km ahead of each car and the cash is yours; caught — a fine of 18–25k plus the loot.</>,
        <><b>Airport, port, station</b>: fly, sail or ride to another city in the world; the price depends on the distance.</>,
        <><b>Military base</b>: battle tanks stand in groups on the city's military grounds, and fighters too on the big ones. Pull up next to one and press <b>H</b> — a theft like any other (see below).</>,
        <><b>Hospital, police</b>: where victims and towed cars go — and where you wake up if your car is wrecked.</>,
      ] },
      { title: 'More', items: [
        <><b>H</b> — hijack a parked car beside you (a service car too, or a tank or a jet off a military base). The chase starts as soon as you take the vehicle. The slower it is compared with the patrol car, the farther away the first patrol starts. Get 2 km away from every patrol car. If they catch you, you pay a fine. After escaping, keep the vehicle in your garage or sell it on the black market for a quarter of its price and get back in your own car. You can only sell a duplicate.</>,
        <><b>Space</b> — nitro while held: burns the bar under the speedometer (a full one lasts 10 seconds); let go and it refills by itself, from empty in 20 seconds.</>,
        <>Controls: <b>K</b> opens the key map. <b>W</b> is gas, <b>S</b> while moving brakes to a stop, release and press again to reverse, <b>A/D</b> steer (double-tap in the air to roll). <b>Shift</b> is the handbrake and a slide; at a stop, gas plus Shift revs the engine and letting Shift go launches. <b>R</b> puts the camera back behind the car, the arrows turn and zoom the view, the cursor at the top edge looks up, and a double-click on the compass sets north up. The mouse wheel sets the camera distance, holding the wheel looks around. In the menu, <b>W</b> drives off and <b>C</b> changes car.</>,
        <><b>J</b> — a ramp (hold to grow, release to place), <b>T</b> — time of day (Shift+T — season), <b>Y</b> — architecture style, <b>M</b> — the map, click to pin a target. <b>Tab</b> — rocket targets, <b>L</b> — headlights, <b>G</b> — the horn, <b>F</b> — police lights, <b>X</b> — the mech's weapon and the dragon's special. <b>Esc</b> — settings.</>,
        <>Online you share the world with other players; <b>Enter</b> — chat. Traffic is calm, but shoot or ram it and it may turn on you.</>,
        <>Money, garage and progress are saved. «Start over» in the settings wipes it all.</>,
      ] },
    ],
    table: { title: 'Cars', car: 'Car', price: 'Price', hp: 'HP', top: 'Top', accel: '0–100', engine: 'Engine', special: 'Special', note: 'Speed in km/h, 0–100 in seconds. HP is toughness: pricier cars take more.', reward: 'mission', steal: 'steal' },
    special: {
      [HAULER_ID]: 'Tow truck: the cable (LMB) hooks cars; impound jobs — +' + formatNumber(IMPOUND_REWARD),
      [FIRE_TRUCK_ID]: 'Water hose; fire calls — +' + FIRE_WINDOW_COIN + ' per window',
      [AMBULANCE_ID]: 'Victims to hospital — +' + formatNumber(AMBULANCE_VICTIM_COIN) + ' each',
      [TAXI_ID]: 'Passenger fares — +' + TAXI_PER_KM + ' per km',
      [BUS_ID]: `Bus stops (+${BUS_FARE_MIN}…${BUS_FARE_MAX}) and tours (+${BUS_PER_PERSON_KM} per person·km)`,
      [BATMOBILE_ID]: 'Guns, wanted hunts, cable (RMB)',
      [FIGHTER_ID]: 'W accelerates and takes off above 200 km/h. Mouse steers, A/D bank and turn, S brakes. AA/DD rolls (shots miss, and you can still fire), SS reverses course, and WW loops. Quickly press W then S for the Cobra, or S then W for the Bell. During the Cobra and the Bell the fighter is immune to attacks and its weapons are off; during the loop and the reversal the weapons stay off too. The Bell needs room to climb. A hard landing on dry ground wrecks the jet. LMB fires the gun. A single right-click fires one rocket. A double right-click fires four. Three quick right-clicks fire two salvos back to back, then the rockets reload.',
      [MECH_ID]: 'Walks (WASD), Shift+A/D to sidestep. The cabin follows the cursor. LMB fires lasers, fire or water (X cycles). RMB launches rockets, double RMB fires a salvo, hold RMB for the shield (burns the nitro). Space activates the jet pack.',
      [SPIDER_ID]: 'WASD to walk, Shift+A/D to sidestep. W at a façade climbs it, S backs down the wall. Space jumps, and pushes off a wall. LMB fires the twin lasers and RMB shoots a web.',
      [LIZARD_ID]: 'WASD to run, climb walls and steer in the air. Shift+A/D to sidestep. Space jumps or pushes off a wall. LMB spits fireballs. RMB lays a mine on the ground or a wall (up to 10), double RMB sets them all off; left alone, a mine goes off after a minute.',
      [SAUCER_ID]: 'WASD to move. Hold Space to rise, release to hover, then hold it again to descend. Hold LMB: the beam lifts the car under the saucer — if it reaches the saucer it is yours and pays like a stolen car; let go early and it drops. Beasts, mechs and tanks are too heavy. RMB launches ball lightning. Hold Shift to cloak: it burns the nitro bar while held.',
      [TIME_MACHINE_ID]: 'Hold Space to lift off and release it to hover. Hold Space again or hold Shift to descend. W/S controls thrust and A/D steers. Up to 160 km/h in the air. Flight burns the nitro bar on its own (a full one lasts 20 seconds) and does not refill until you land; with an empty bar it will not lift off.',
      [TANK_ID]: 'WASD to drive and pivot on the tracks. LMB fires pulse lasers (they set windows alight), RMB launches a rocket, and double RMB fires a salvo.',
      [BATTLE_TANK_ID]: 'WASD to drive and pivot on the tracks; the turret follows the sight. LMB fires a shell from the cannon, RMB the turret machine gun (it fires while held).',
      [WORM_ID]: 'W crawls at one pace, A/D turn (without W it creeps). S rears it up on its tail while held, and it lobs its fireballs from there; LMB up on its tail slams its jaws down onto the ground somewhere ahead, roaring. LMB bites into the ground and down it goes: underground you see its outline through the houses, and a sight ring marks where it will come up — LMB again and it bursts out (not inside a house or a river), biting whatever is over the hole. S underground brings it half way out, roaring with its jaws wide: then RMB lobs fireballs, LMB dives in an arch back into the ground ahead, W pulls it right out, and S again hides it back underground. RMB spits fireballs at the sight, hold for a stream. Underground nothing can reach it, except while it is half way out.',
      [DRAGON_ID]: 'A/D turn, S backs up; W sets it off on a run, its steps quicker and longer into a gallop, and up it goes. LMB bites with the nearest head, hold LMB to breathe fire from all three. RMB whips the tail toward the sight, swinging round (at most one every 0.65 s). Hold RMB for a second for the move X picks: rear up and roar, firing four fireballs per second from each mouth, or the fire spiral in place. In the air: W/S faster/slower, Space climbs, Shift descends, slow down with S to land. LMB spits three fireballs in a fan; hold LMB and they grow at the mouths to three times the size, let go and they fly at the sight: a huge burst and a pillar of fire for a couple of seconds; RMB strikes down under it with the tail.',
      [DINO_ID]: 'WASD to walk, Shift+A/D to sidestep, Space to jump. LMB breathes fire, double LMB roars and sweeps fire and lasers. Hold RMB for repeated eye laser pulses (they set windows alight), double RMB fires both rocket pods.',
      police: 'Police lights (F), wanted hunts',
    },
    guns: 'Guns',
  };
}

function specialOf(car: Car, c: Copy) {
  if (POLICE_IDS.has(car.id)) return `${c.special.police}, ${c.guns.toLowerCase()}`;
  return c.special[car.id] ?? (UNARMED_IDS.has(car.id) ? '' : c.guns);
}

export default function RulesDialog({ onClose }: { onClose: () => void }) {
  useLang();
  const lang = getLang();
  const c = copy(lang === 'ru' || lang === 'pt' ? lang : 'en');
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  const shelf = [...cars].sort(compareFleet);
  return (
    <div className="ui-backdrop" role="presentation" onPointerDown={onClose}>
      <section className="ui-dialog rules" role="dialog" aria-label={t('rules.title')} onPointerDown={(e) => e.stopPropagation()}>
        <h2 className="ui-title">{t('rules.title')}</h2>
        <div className="rules-body">
          {c.intro.map((p, i) => <p key={i} className="rules-lead">{p}</p>)}
          {c.sections.map((s) => (
            <section key={s.title}>
              <h3>{s.title}</h3>
              <ul>{s.items.map((item, i) => <li key={i}>{item}</li>)}</ul>
            </section>
          ))}
          <section>
            <h3>{c.table.title}</h3>
            <div className="rules-table">
              <table>
                <thead>
                  <tr><th>{c.table.car}</th><th>{c.table.price}</th><th>{c.table.hp}</th><th>{c.table.top}</th><th>{c.table.accel}</th><th>{c.table.engine}</th><th>{c.table.special}</th></tr>
                </thead>
                <tbody>
                  {shelf.map((car) => (
                    <tr key={car.id}>
                      <td className="rules-car">{vehicleName(car)}</td>
                      <td>{isShopCar(car.id) ? <Price value={carPrice(car)} /> : isStealOnly(car.id) ? c.table.steal : c.table.reward}</td>
                      <td>{formatNumber(car.maxHp)}</td>
                      <td>{formatNumber(Math.round(car.maxSpeed * 3.6))}</td>
                      <td>{car.id === MECH_ID || car.id === DINO_ID || car.id === DRAGON_ID || car.id === WORM_ID ? '—' : formatNumber(Math.round(100 / 3.6 / car.acceleration * 10) / 10)}</td>
                      <td>{car.engine ? `${formatNumber(car.engine)} L` : '—'}</td>
                      <td className="rules-special">{specialOf(car, c)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="ui-text">{c.table.note}</p>
          </section>
        </div>
        <div className="ui-actions">
          <button type="button" className="ui-btn" autoFocus onClick={onClose}>{t('keys.close')}</button>
        </div>
      </section>
    </div>
  );
}
