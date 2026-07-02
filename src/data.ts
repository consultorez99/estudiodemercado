import { migrateMarketData } from "./store";

// Semilla de demostración. Se normaliza al esquema Property (types.ts) al cargar:
// completa bedrooms/bathrooms/parking/postalCode/operation con defaults.
export const marketData = migrateMarketData({
  properties: [
    {
      id: 1,
      project: "Private Listing",
      location: "Arroyo El Molino",
      price: 4700000,
      sqm: 140,
      amenities: ["laundry_area", "air_conditioning", "storage", "covered_parking"],
      status: "Usado"
    },
    {
      id: 2,
      project: "Private Listing",
      location: "Misión del Campanario",
      price: 4045596,
      sqm: 106,
      amenities: ["closets", "laundry_area", "storage", "electric_gate", "elevator", "pool", "garden", "palapa", "cistern", "underground_parking"],
      status: "Usado"
    },
    {
      id: 3,
      project: "Private Listing",
      location: "Misión del Campanario",
      price: 4075197,
      sqm: 106,
      amenities: ["closets", "laundry_area", "storage", "electric_gate", "elevator", "pool", "garden", "palapa", "cistern", "underground_parking"],
      status: "Usado"
    },
    {
      id: 4,
      project: "Torre Sierra Hermosa",
      location: "Los Bosques",
      price: 7000000,
      sqm: 235,
      amenities: ["gym", "security", "pool", "bbq_area", "game_room"],
      status: "Usado"
    },
    {
      id: 5,
      project: "Private Listing",
      location: "Bosques del Prado Norte",
      price: 6700000,
      sqm: 204,
      amenities: ["security", "bbq_area", "terrace"],
      status: "Usado"
    },
    {
      id: 6,
      project: "Torre Norte",
      location: "Los Calicantos",
      price: 6600000,
      sqm: 160,
      amenities: ["pool", "gym", "security", "controlled_access", "green_areas", "storage"],
      status: "Usado"
    },
    {
      id: 7,
      project: "Private Listing",
      location: "Valle del Campestre",
      price: 3195000,
      sqm: 140,
      amenities: ["maid_room", "equipped_kitchen", "cistern"],
      status: "Usado"
    },
    {
      id: 8,
      project: "Torre Terzetto",
      location: "Terzetto",
      price: 6000000,
      sqm: 180,
      amenities: ["pool", "indoor_pool", "gym", "lounge", "terrace", "business_center", "kids_play_area", "security", "concierge", "valet_parking", "housekeeping", "bar"],
      status: "Usado"
    },
    {
      id: 9,
      project: "Mision 208",
      location: "Misión del Campanario",
      price: 3532121,
      sqm: 92,
      amenities: ["terrace", "laundry_area", "pool"],
      status: "Usado"
    },
    {
      id: 10,
      project: "Private Listing",
      location: "San José del Arenal",
      price: 2390000,
      sqm: 65,
      amenities: ["security", "clubhouse", "green_areas", "bbq_area", "commercial_area", "storage", "balcony", "elevator", "multi_purpose_room", "terrace"],
      status: "Usado"
    },
    {
      id: 11,
      project: "Private Listing",
      location: "Bosques del Prado Norte",
      price: 4950000,
      sqm: 130,
      amenities: ["security", "bbq_area", "terrace"],
      status: "Usado"
    },
    {
      id: 12,
      project: "Amaité",
      location: "Valle de Santa Teresa",
      price: 3000000,
      sqm: 70,
      amenities: ["laundry_area", "concierge", "parcel_locker", "elevator", "bike_parking", "urban_garden", "kids_play_area", "bbq_area", "gym", "tool_station", "security"],
      status: "Usado"
    },
    {
      id: 13,
      project: "Private Listing",
      location: "Pozo Bravo Norte",
      price: 1745000,
      sqm: 94,
      amenities: ["laundry_area"],
      status: "Usado"
    },
    {
      id: 14,
      project: "Private Listing",
      location: "Campestre",
      price: 3031782,
      sqm: 69,
      amenities: ["gym", "heated_pool", "roof_garden", "coworking", "event_hall", "kids_play_area", "bbq_area", "terrace", "green_areas", "pet_friendly", "security", "fire_pit_area", "lounge"],
      status: "Usado"
    },
    {
      id: 15,
      project: "Torre Marabella Residencial",
      location: "Arroyo del Molino Norte",
      price: 2200000,
      sqm: 90,
      amenities: ["bbq_area", "terrace"],
      status: "Usado"
    },
    {
      id: 16,
      project: "Private Listing",
      location: "Los Calicantos",
      price: 5300000,
      sqm: 148,
      amenities: ["gym", "security", "elevator", "heated_pool", "event_hall", "bbq_area", "kids_play_area", "guest_parking"],
      status: "Usado"
    },
    {
      id: 17,
      project: "Montecristo",
      location: "Villas del Campestre",
      price: 2582970,
      sqm: 70,
      amenities: ["terrace", "covered_parking", "gym", "roof_garden", "coworking", "security_cameras", "maid_room", "elevator", "security"],
      status: "Usado"
    },
    {
      id: 18,
      project: "Marabella",
      location: "Trojes del Sol",
      price: 2100000,
      sqm: 90,
      amenities: ["laundry_area", "parking", "equipped_kitchen", "closets", "terrace"],
      status: "Usado"
    },
    {
      id: 19,
      project: "SoHma Urban Living",
      location: "Pocitos",
      price: 2925000,
      sqm: 68,
      amenities: ["lobby", "coworking", "wellness_area", "recreation_area", "pool", "kids_play_area", "pet_friendly", "social_areas", "equipped_kitchen", "closets"],
      status: "Usado"
    },
    {
      id: 20,
      project: "Private Listing",
      location: "Misión del Campanario",
      price: 3532121,
      sqm: 92,
      amenities: ["laundry_area", "closets", "storage", "stationary_gas", "electric_gate", "elevator", "pool", "garden", "palapa", "cistern", "underground_parking"],
      status: "Usado"
    },
    {
      id: 21,
      project: "Amaité",
      location: "Valle de Santa Teresa",
      price: 3200000,
      sqm: 125,
      amenities: ["terrace", "laundry_area", "equipped_kitchen", "parcel_locker", "concierge", "bbq_area", "game_room", "urban_garden", "gym"],
      status: "Usado"
    },
    {
      id: 22,
      project: "Private Listing",
      location: "Misión del Campanario",
      price: 3679339,
      sqm: 109,
      amenities: ["terrace", "closets", "laundry_area", "storage", "stationary_gas", "electric_gate", "elevator", "pool", "garden", "palapa", "cistern", "underground_parking"],
      status: "Usado"
    },
    {
      id: 23,
      project: "Private Listing",
      location: "Misión del Campanario",
      price: 4321959,
      sqm: 109,
      amenities: ["laundry_area", "closets", "storage", "stationary_gas", "electric_gate", "elevator", "pool", "garden", "palapa", "cistern", "underground_parking", "terrace"],
      status: "Usado"
    },
    {
      id: 24,
      project: "Private Listing",
      location: "Misión del Campanario",
      price: 4209633,
      sqm: 109,
      amenities: ["laundry_area", "closets", "storage", "stationary_gas", "electric_gate", "elevator", "pool", "garden", "palapa", "cistern", "underground_parking", "terrace"],
      status: "Usado"
    },
    {
      id: 25,
      project: "Private Listing",
      location: "Misión del Campanario",
      price: 4180256,
      sqm: 109,
      amenities: ["terrace", "closets", "laundry_area", "storage", "stationary_gas", "electric_gate", "elevator", "pool", "garden", "palapa", "cistern", "underground_parking"],
      status: "Usado"
    },
    {
      id: 26,
      project: "Private Listing",
      location: "Misión del Campanario",
      price: 3941567,
      sqm: 106,
      amenities: ["terrace", "closets", "laundry_area", "storage", "stationary_gas", "electric_gate", "elevator", "pool", "garden", "palapa", "cistern", "underground_parking"],
      status: "Usado"
    },
    {
      id: 27,
      project: "Torres Vertika",
      location: "Trojes de Alonso",
      price: 4060000,
      sqm: 80,
      amenities: ["air_conditioning", "gym", "coworking", "terrace", "roof_garden", "fire_pit_area", "bbq_area", "jacuzzi", "bike_storage", "security_cameras", "security", "moving_hoist", "pet_friendly", "covered_parking", "storage", "lobby", "accessible_features"],
      status: "Usado"
    },
    {
      id: 28,
      project: "Torres Vertika",
      location: "Trojes de Alonso",
      price: 3065000,
      sqm: 80,
      amenities: ["air_conditioning", "gym", "coworking", "terrace", "roof_garden", "fire_pit_area", "bbq_area", "jacuzzi", "bike_storage", "security_cameras", "security", "moving_hoist", "pet_friendly", "covered_parking", "storage", "lobby", "delivery_zone", "accessible_features"],
      status: "Usado"
    },
    {
      id: 29,
      project: "Green Towers",
      location: "Arroyo El Molino",
      price: 6000000,
      sqm: 130,
      amenities: ["security", "elevator", "pool", "kids_play_area", "tv_room", "social_areas", "green_areas", "bbq_area"],
      status: "Usado"
    },
    {
      id: 30,
      project: "Private Listing",
      location: "Villas de San Nicolás",
      price: 3297500,
      sqm: 84,
      amenities: ["terrace", "lobby", "lounge", "elevator", "kids_play_area", "gym", "bbq_area", "bike_parking", "parcel_locker", "car_elevator", "storage", "security_cameras"],
      status: "Usado"
    },
    {
      id: 31,
      project: "Torre Norte Calicantos",
      location: "Trojes del Sol",
      price: 5675000,
      sqm: 148,
      amenities: ["pool", "gym", "terrace", "green_areas", "lobby", "security", "air_conditioning", "solar_panels", "water_purifier", "elevator"],
      status: "Usado"
    },
    {
      id: 32,
      project: "Torres Rincon del Pilar",
      location: "Pocitos",
      price: 4700000,
      sqm: 110,
      amenities: ["air_conditioning", "equipped_kitchen"],
      status: "Usado"
    },
    {
      id: 33,
      project: "Torre Elite Sierra Hermosa",
      location: "Los Bosques",
      price: 4060000,
      sqm: 130,
      amenities: ["terrace"],
      status: "Usado"
    },
    {
      id: 34,
      project: "Torre Universidad",
      location: "Fátima",
      price: 2502360,
      sqm: 65,
      amenities: ["air_conditioning", "storage", "car_elevator", "laundry_area"],
      status: "Usado"
    },
    {
      id: 35,
      project: "Private Listing",
      location: "Misión del Campanario",
      price: 3500000,
      sqm: 148,
      amenities: ["terrace", "laundry_area", "equipped_kitchen", "storage", "private_roof_garden", "electric_gate", "closets"],
      status: "Usado"
    },
    {
      id: 36,
      project: "SoHma Urban Living",
      location: "Pocitos",
      price: 2095000,
      sqm: 50,
      amenities: ["coworking", "wellness_area", "recreation_area", "pool", "social_areas", "equipped_kitchen", "closets"],
      status: "Usado"
    },
    {
      id: 37,
      project: "Private Listing",
      location: "Bosques del Prado Norte",
      price: 4110000,
      sqm: 118,
      amenities: ["gym", "equipped_kitchen", "laundry_area", "cistern", "elevator", "bbq_area", "security"],
      status: "Usado"
    },
    {
      id: 38,
      project: "Private Listing",
      location: "Bosques del Prado Norte",
      price: 4060000,
      sqm: 116,
      amenities: ["terrace", "linen_closet", "walk_in_closet"],
      status: "Usado"
    },
    {
      id: 39,
      project: "Torre residencial Amaité",
      location: "Trojes de Oriente",
      price: 3300000,
      sqm: 85,
      amenities: ["laundry_area", "equipped_kitchen", "kitchen_bar", "parking"],
      status: "Usado"
    },
    {
      id: 40,
      project: "Torre residencial Amaité",
      location: "Trojes de Oriente",
      price: 3000000,
      sqm: 71,
      amenities: ["laundry_area", "equipped_kitchen", "kitchen_bar", "parking"],
      status: "Usado"
    },
    {
      id: 41,
      project: "Villa Palmira",
      location: "Trojes de Kristal",
      price: 2200000,
      sqm: 93,
      amenities: ["laundry_area", "security", "event_hall", "sports_court", "solar_heater", "pressure_water_system"],
      status: "Usado"
    },
    {
      id: 42,
      project: "Private Listing",
      location: "Silos",
      price: 5500000,
      sqm: 166,
      amenities: ["laundry_area", "air_conditioning", "maid_room", "terrace", "storage", "cistern", "hydropneumatic_system", "water_softener", "gym", "bbq_area", "elevator", "security_cameras"],
      status: "Usado"
    },
    {
      id: 43,
      project: "Terrabit",
      location: "Pocitos",
      price: 5317120,
      sqm: 131,
      amenities: ["security", "storage", "roof_garden", "terrace", "water_heater", "pressure_water_system", "hydropneumatic_system"],
      status: "Usado"
    },
    {
      id: 44,
      project: "Torre Cadaqués",
      location: "Aguascalientes Norte",
      price: 2804020,
      sqm: 55,
      amenities: ["gym", "pool", "kids_pool", "sauna", "steam_room", "changing_rooms", "climbing_wall", "squash_court", "paddle_court", "event_hall"],
      status: "Usado"
    },
    {
      id: 45,
      project: "Private Listing",
      location: "Bosques del Prado Sur",
      price: 2702909,
      sqm: 0,
      amenities: [],
      status: "Usado"
    },
    {
      id: 46,
      project: "Private Listing",
      location: "San José del Arenal",
      price: 2509920,
      sqm: 0,
      amenities: ["laundry_area"],
      status: "Usado"
    },
    {
      id: 47,
      project: "Private Listing",
      location: "Los Calicantos",
      price: 5876104,
      sqm: 288,
      amenities: ["gym", "security", "service_entrance", "outdoor_parking", "elevator", "green_areas", "terrace", "bbq_area", "steam_room"],
      status: "Usado"
    }
  ]
});
