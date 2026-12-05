import proj4 from "proj4";

/** OSGB36 / British National Grid (EPSG:27700), with the standard 7-parameter datum shift. */
const BNG =
  "+proj=tmerc +lat_0=49 +lon_0=-2 +k=0.9996012717 +x_0=400000 +y_0=-100000 +ellps=airy +towgs84=446.448,-125.157,542.06,0.15,0.247,0.842,-20.489 +units=m +no_defs";

/**
 * Latitude/longitude to `[easting, northing]` in BNG metres. Good to a few metres,
 * which is plenty for placing a dot on a ward map; do not use it for survey work.
 */
export function toBng(latitude: number, longitude: number): readonly [number, number] {
  const [easting, northing] = proj4("EPSG:4326", BNG, [longitude, latitude]);
  return [easting!, northing!];
}
