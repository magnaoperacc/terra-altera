# Data licenses

Terra Altera ships or derives data from the following sources. Keep this
file in step whenever a source or its license changes.

| Data | Source | License | Where it is used |
| --- | --- | --- | --- |
| Country, subdivision and coastline geometry | [Natural Earth](https://www.naturalearthdata.com/) | [Public domain](https://www.naturalearthdata.com/terms-of-use/) | Earth reference coastlines, land mask, province borders, auto-naming, base geography and all present-day region views |
| Built-in alternate-history example maps | Wikimedia Commons uploads by Hibernian and Tpe.g5.stan | CC0 1.0 Universal, as marked by their uploaders | The two bundled example worlds and the landing-page demo |
| World Bank indicators | [World Bank](https://data.worldbank.org/) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | The built-in Explore indicators and country insights |

Terra Altera never republishes a user's uploaded map image. Imported worlds
contain only the derived borders, names and data that the user saves. The
original image stays in the browser unless the user shares a world, and a
shared world does not include the image.

## Attribution requirements

World Bank data must retain attribution in user-facing displays and exports.
The application prints the effective indicator name, provider, retrieval
date and license beside affected maps and exports. Keep that credit intact.

The Natural Earth terms of use state that the data is in the public domain.
The project nevertheless includes this file so downstream users and package
maintainers do not have to rediscover the source and rights for themselves.
