// Categories and the keyword matcher that sorts an expense by its description.
// A word ending in "!" must match as a whole word. Add your own words freely.
export const CATS = [
  { id: 'food', name: 'Food & Drinks', kw: 'tea!,chai,coffee,tiffin,tiffen,breakfast,lunch,dinner,meal,food,snack,biryani,dosa,idli,vada,puri!,parota,parotta,paratha,chapati,roti!,rice!,curry,juice,water,bottle,biscuit,fruit,banana,hotel,restaurant,canteen,mess!,bakery,milk,lassi,soda,drink,sweet,bread,egg!,eggs!,upma,pongal,sambar,curd,buttermilk,ice cream,thali,sandwich,noodles,samosa' },
  { id: 'travel', name: 'Travel & Fuel', kw: 'bus(?:es)?!,train!,flight,cab!,taxi,auto!,autos!,ola!,uber,rapido,petrol,diesel,fuel,cng!,toll,parking,ticket,metro!,ksrtc,tsrtc,jeep,ropeway,doli!,dolly,porter,ferry,boat,transport,travel,fare!,ride!,car!,cars!,bike!,driver,tempo,traveller,gas!' },
  { id: 'stay', name: 'Stay', kw: 'room,lodge,lodging,stay,dorm,accommodation,cottage,guest house,hostel,resort,rent!,booking,check in,homestay' },
  { id: 'pooja', name: 'Pooja & Temple', kw: 'pooja,puja,temple,darshan,archana,abhishek,neyyabhishekam,ghee,coconut,irumudi,kattu,prasad,offering,donation,hundi,dakshina,vazhipadu,mala!,maala,camphor,karpuram,agarbatti,incense,flower,kumkum,vibhuti,vibhuthi,sannidhanam,annadan,annadhan,devaswom,ayyappa' },
  { id: 'shop', name: 'Shopping', kw: 'shop,shopping,souvenir,gift,towel,dress!,vastram,dhoti,shirt,bag!,bags!,sandal,chappal,slipper,shoe,torch,flashlight,battery,sheet!,mat!,blanket,cloth,toy,bought,buy,purchase,market,mall,umbrella,raincoat,sweater,cap!,lungi,bedsheet' },
  { id: 'med', name: 'Medical', kw: 'medicine,tablet,pharmacy,medical,doctor,clinic,hospital,first aid,bandage,ointment,pain,balm,volini,spray,oxygen,ors!,dolo,paracetamol,pill!,syrup,inhaler,dressing' },
  { id: 'other', name: 'Other', kw: '' },
];

// When two categories score the same, the earlier one in this list wins.
const PRIORITY = ['pooja', 'med', 'stay', 'travel', 'food', 'shop'];

CATS.forEach((c) => {
  if (!c.kw) return;
  const parts = c.kw.split(',').map((w) => {
    w = w.trim();
    return w.slice(-1) === '!' ? w.slice(0, -1) + '\\b' : w;
  });
  c.re = new RegExp('\\b(?:' + parts.join('|') + ')', 'gi');
});

export function detect(text) {
  text = (text || '').toLowerCase();
  if (!text.trim()) return 'other';
  let best = 'other', bs = 0, bp = 99;
  CATS.forEach((c) => {
    if (!c.re) return;
    const m = text.match(c.re);
    const s = m ? m.length : 0;
    if (!s) return;
    const p = PRIORITY.indexOf(c.id);
    if (s > bs || (s === bs && p < bp)) { best = c.id; bs = s; bp = p; }
  });
  return best;
}

export function catOf(id) {
  for (let i = 0; i < CATS.length; i++) if (CATS[i].id === id) return CATS[i];
  return CATS[CATS.length - 1];
}
