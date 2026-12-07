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

## Census 2021 (indicators)

`data/indicators/census-2021.json` holds counts from the 2021 Census, published
by the Office for National Statistics (ONS) through [Nomis](https://www.nomisweb.co.uk/)
at Output Area level (tables TS001, TS021, TS037, TS045, TS054) and summed by us
to 2026 wards, local authority districts and nations with the ONS lookup
`OA21_WD26_LAD26_EW_LU`, which is a best-fit lookup. It is available under the
Open Government Licence v3.0 and every output carries:

> Source: Office for National Statistics licensed under the Open Government Licence v.3.0
> Contains OS data © Crown copyright and database right [year]

(the first line is the wording ONS gives for its lookups and the Nomis
[copyright page](https://www.nomisweb.co.uk/home/copyright.asp) asks for
"a source accreditation to ONS: Source: Office for National Statistics"; the
second is the boundary statement for the lookup, `[year]` being its release
year.) No Census-specific wording beyond these was found; confirm with ONS
(census.customerservices@ons.gov.uk) before treating this as final.

Disclosure control, which tools must carry with the numbers. ONS
([Protecting personal data in Census 2021 results](https://www.ons.gov.uk/peoplepopulationandcommunity/populationandmigration/populationestimates/methodologies/protectingpersonaldataincensus2021results)):
"We used targeted record swapping ... the geographies were changed for between
7% and 10% of households ... We used a cell key method ... adding "noise" to
every dataset, known as data perturbation; a typical dataset would have around
14% of cell counts perturbed by a small amount, and small counts were more
likely to have been perturbed than large counts." So sums of Output Areas need
not match published ward figures or each other across tables. The Nomis terms
also say: "You shall not use products to attempt to obtain or derive
information relating specifically to an identified person, household or
business, nor claim to have obtained or derived such information."

Small numbers. Because small counts are the most affected by this noise, we
flag every ratio whose denominator is under 100 (`smallNumbers`) and show
percentages as whole numbers. ONS gives no numeric threshold: 100 and zero
decimals are our own conservative choice, recorded in the dataset record and
explained in [GLOSSARY.md](GLOSSARY.md) ("Small numbers"). Never show a ratio
on a small denominator without the flag, and never present a count as exact.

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
