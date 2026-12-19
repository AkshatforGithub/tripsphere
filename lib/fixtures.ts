import type { DemoUser, Property, RoomType } from "./types";

export const DEMO_USERS: DemoUser[] = [
  { id: "u-maya", name: "Maya Fernandes", role: "traveler" },
  { id: "u-jonas", name: "Jonas Berg", role: "traveler" },
  { id: "u-omar", name: "Omar Haddad", role: "manager", propertyId: "p-alfama" },
  { id: "u-lena", name: "Lena Novak", role: "support" },
  { id: "u-admin", name: "Priya Shah", role: "admin" },
];

export const PROPERTIES: Property[] = [
  { id: "p-alfama", name: "Casa Alfama", city: "Lisbon", country: "Portugal", area: "Alfama", stars: 4, rating: 4.7, amenities: ["wifi", "breakfast", "terrace"], blurb: "Tiled townhouse above the river with a rooftop terrace.", lat: 38.7116, lng: -9.1301, hue: 18, taxPct: 6 },
  { id: "p-tejo", name: "Rio Tejo Hotel", city: "Lisbon", country: "Portugal", area: "Cais do Sodré", stars: 3, rating: 4.3, amenities: ["wifi", "gym"], blurb: "Simple rooms a block from the ferry piers.", lat: 38.7063, lng: -9.1441, hue: 200, taxPct: 6 },
  { id: "p-gion", name: "Gion Lantern Inn", city: "Kyoto", country: "Japan", area: "Gion", stars: 4, rating: 4.8, amenities: ["wifi", "breakfast", "onsen"], blurb: "Machiya inn with tatami rooms and a cedar bath.", lat: 35.0037, lng: 135.7788, hue: 350, taxPct: 10 },
  { id: "p-kamo", name: "Kamo River Stay", city: "Kyoto", country: "Japan", area: "Demachiyanagi", stars: 3, rating: 4.4, amenities: ["wifi", "bikes"], blurb: "Riverside rooms with free bikes for the delta.", lat: 35.0302, lng: 135.7726, hue: 140, taxPct: 10 },
  { id: "p-bokaap", name: "Bo-Kaap House", city: "Cape Town", country: "South Africa", area: "Bo-Kaap", stars: 4, rating: 4.6, amenities: ["wifi", "pool", "breakfast"], blurb: "Colourful guesthouse under Signal Hill with a plunge pool.", lat: -33.9206, lng: 18.4153, hue: 45, taxPct: 15 },
  { id: "p-camps", name: "Camps Bay Suites", city: "Cape Town", country: "South Africa", area: "Camps Bay", stars: 5, rating: 4.9, amenities: ["wifi", "pool", "gym", "breakfast"], blurb: "Ocean-view suites below the Twelve Apostles.", lat: -33.9508, lng: 18.3776, hue: 190, taxPct: 15 },
];

export const ROOM_TYPES: RoomType[] = [
  { id: "r-alfama-dbl", propertyId: "p-alfama", name: "Deluxe Double", beds: "1 queen", maxGuests: 2, baseRateCents: 12800, total: 4 },
  { id: "r-alfama-twin", propertyId: "p-alfama", name: "Twin Room", beds: "2 singles", maxGuests: 2, baseRateCents: 10400, total: 3 },
  { id: "r-alfama-loft", propertyId: "p-alfama", name: "River Loft", beds: "1 king + sofa bed", maxGuests: 4, baseRateCents: 19500, total: 1 },
  { id: "r-tejo-std", propertyId: "p-tejo", name: "Standard", beds: "1 double", maxGuests: 2, baseRateCents: 8600, total: 8 },
  { id: "r-tejo-fam", propertyId: "p-tejo", name: "Family", beds: "1 double + 2 singles", maxGuests: 4, baseRateCents: 13200, total: 3 },
  { id: "r-gion-tatami", propertyId: "p-gion", name: "Tatami Room", beds: "2 futons", maxGuests: 2, baseRateCents: 16500, total: 4 },
  { id: "r-gion-suite", propertyId: "p-gion", name: "Garden Suite", beds: "1 king", maxGuests: 3, baseRateCents: 26000, total: 1 },
  { id: "r-kamo-std", propertyId: "p-kamo", name: "River Double", beds: "1 double", maxGuests: 2, baseRateCents: 9200, total: 6 },
  { id: "r-bokaap-dbl", propertyId: "p-bokaap", name: "Garden Double", beds: "1 queen", maxGuests: 2, baseRateCents: 9800, total: 5 },
  { id: "r-bokaap-fam", propertyId: "p-bokaap", name: "Family Room", beds: "1 queen + bunk", maxGuests: 4, baseRateCents: 14500, total: 2 },
  { id: "r-camps-ocean", propertyId: "p-camps", name: "Ocean Suite", beds: "1 king", maxGuests: 2, baseRateCents: 31000, total: 3 },
  { id: "r-camps-pent", propertyId: "p-camps", name: "Penthouse", beds: "2 kings", maxGuests: 4, baseRateCents: 52000, total: 1 },
];

export const AMENITIES = ["wifi", "breakfast", "pool", "gym", "terrace", "onsen", "bikes"];
