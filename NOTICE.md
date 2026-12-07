# Licensing and attribution

This repository has two kinds of content under two licences.

| Content | Licence |
| --- | --- |
| Source code (`src/`, `pipeline/`, tests, docs) | [MIT](LICENSE) |
| Built data (`data/*.json`, `data/*.topo.json`) and anything rendered from it | [Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/) (OGL) |

The built data is derived from Office for National Statistics (ONS) products
that are published under the OGL. ONS requires the statements below to be
shown whenever its material is reproduced, so every built file records them
and every rendered map prints them in its footer. The licence terms are on
the [ONS licences page](https://www.ons.gov.uk/methodology/geography/licences).

## Statements

Boundaries (wards, local authority districts, Output Areas):

> Source: Office for National Statistics licensed under the Open Government Licence v.3.0
> Contains OS data © Crown copyright and database right [year]

Anything derived from the postcode lookup (NSPL), including postcode sectors
and parent lookups:

> Source: Office for National Statistics licensed under the Open Government Licence v.3.0
> Contains OS data © Crown copyright and database right [year]
> Contains Royal Mail data © Royal Mail copyright and database right [year]

`[year]` is the year of the ONS release the data came from, which is recorded
in each built file.

## Northern Ireland

ONS postcode products include Northern Ireland (`BT`) postcodes that need a
separate licence from Land and Property Services for commercial use. This
project does not use them. The pipeline only reads England and Wales rows, and
checks that no `BT` postcode reaches any output.

## Not legal advice

This summary records how we read the sources' own terms. Check the linked
licences before relying on it for anything commercial.

## Fonts

Map text is set in [IBM Plex Sans](https://github.com/IBM/plex), bundled in
`fonts/` under the SIL Open Font License 1.1 (see `fonts/OFL.txt`).
