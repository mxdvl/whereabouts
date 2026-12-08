/**
 * Welsh names of nations, regions and Welsh local authorities, so `find_place` finds Cardiff as Caerdydd.
 * Wards carry their Welsh name in the data (`nameCy`); the authority, region and nation shapes do not, and
 * the topology holds English names only. These are the names ONS publishes in the `NMW` column of its
 * LAD, RGN and CTRY name tables, copied here once (nothing is fetched). `src/welsh-names.test.ts` checks that
 * every code exists and that its English name here is the one in the data. English authorities have no Welsh name.
 * No `node:*` imports: the Worker uses it.
 */

export type WelshName = Readonly<{ english: string; cymraeg: string }>;

export const WELSH_NAMES: Readonly<Record<string, WelshName>> = {
  // Nations
  E92000001: { english: "England", cymraeg: "Lloegr" },
  W92000004: { english: "Wales", cymraeg: "Cymru" },
  // Regions of England
  E12000001: { english: "North East", cymraeg: "Gogledd Ddwyrain Lloegr" },
  E12000002: { english: "North West", cymraeg: "Gogledd Orllewin Lloegr" },
  E12000003: { english: "Yorkshire and The Humber", cymraeg: "Swydd Efrog a Humber" },
  E12000004: { english: "East Midlands", cymraeg: "Dwyrain Canolbarth Lloegr" },
  E12000005: { english: "West Midlands", cymraeg: "Gorllewin Canolbarth Lloegr" },
  E12000006: { english: "East of England", cymraeg: "Dwyrain Lloegr" },
  E12000007: { english: "London", cymraeg: "Llundain" },
  E12000008: { english: "South East", cymraeg: "De Ddwyrain Lloegr" },
  E12000009: { english: "South West", cymraeg: "De Orllewin Lloegr" },
  // Principal areas of Wales
  W06000001: { english: "Isle of Anglesey", cymraeg: "Ynys Môn" },
  W06000002: { english: "Gwynedd", cymraeg: "Gwynedd" },
  W06000003: { english: "Conwy", cymraeg: "Conwy" },
  W06000004: { english: "Denbighshire", cymraeg: "Sir Ddinbych" },
  W06000005: { english: "Flintshire", cymraeg: "Sir y Fflint" },
  W06000006: { english: "Wrexham", cymraeg: "Wrecsam" },
  W06000008: { english: "Ceredigion", cymraeg: "Ceredigion" },
  W06000009: { english: "Pembrokeshire", cymraeg: "Sir Benfro" },
  W06000010: { english: "Carmarthenshire", cymraeg: "Sir Gaerfyrddin" },
  W06000011: { english: "Swansea", cymraeg: "Abertawe" },
  W06000012: { english: "Neath Port Talbot", cymraeg: "Castell-nedd Port Talbot" },
  W06000013: { english: "Bridgend", cymraeg: "Pen-y-bont ar Ogwr" },
  W06000014: { english: "Vale of Glamorgan", cymraeg: "Bro Morgannwg" },
  W06000015: { english: "Cardiff", cymraeg: "Caerdydd" },
  W06000016: { english: "Rhondda Cynon Taf", cymraeg: "Rhondda Cynon Taf" },
  W06000018: { english: "Caerphilly", cymraeg: "Caerffili" },
  W06000019: { english: "Blaenau Gwent", cymraeg: "Blaenau Gwent" },
  W06000020: { english: "Torfaen", cymraeg: "Tor-faen" },
  W06000021: { english: "Monmouthshire", cymraeg: "Sir Fynwy" },
  W06000022: { english: "Newport", cymraeg: "Casnewydd" },
  W06000023: { english: "Powys", cymraeg: "Powys" },
  W06000024: { english: "Merthyr Tydfil", cymraeg: "Merthyr Tudful" },
};
