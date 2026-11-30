---
name: metix-researcher-search
description: Use when finding researchers, scholars or academic authors on Metix AI by what they published (papers on a topic, at a venue, in a year range), by institution, research field or citation metrics; when looking up papers or institutions; and when reading the researcher, paper or institution records behind the ids.
---

# Metix AI researcher search

Three datasets that point at each other: researchers, their papers, and the
institutions on those papers. Each search returns ids; each detail call returns
records. A researcher search can also ask "has at least one paper matching
these conditions" through `has_paper`, which is how you find people by what
they actually work on.

**Experimental, REST only.** These routes carry `maturity: experimental` in
`GET /contract` while we collect reports and stabilise them. The routes, field
names and prices are the contract; what can still move is the data under them
and the ranking. There are no MCP tools for them yet, so call them with HTTPS
requests under the same key. A `503` with `error_code` `service_unavailable`
means the data is temporarily unavailable: retry with bounded backoff or tell
the user, and do not try other paths.

## Resources

```
API     https://mira-api.metix.ai
        POST /v1/researchers/query                 where, size, after, order_by, paper_match
        POST /v1/papers/query                      where, size, after, order_by
        POST /v1/institutions/query                where, size, after
        POST /entity/v1/researchers/detail-by-id   researcher_ids (1 to 100), _source
        POST /entity/v1/papers/detail-by-id        paper_ids (1 to 100), _source
        POST /entity/v1/institutions/detail-by-id  institution_ids (1 to 100), _source
        GET /version            deployed version and contract hash (free)
        GET /contract           field names, operators, closed values, limits (free, no key needed)
        GET /auth/key/status    key state and remaining API Credits (free)
        GET /docs               tutorial catalog; add .md to any page for Markdown
        /mcp                    MCP endpoint, same key (people, jobs, companies, contact only)

Docs    https://mira-api.metix.ai/docs/api/researchers.md
        https://mira-api.metix.ai/docs/api/researchers/record.md
        https://mira-api.metix.ai/docs/api/papers.md
        https://mira-api.metix.ai/docs/api/papers/record.md
        https://mira-api.metix.ai/docs/api/institutions.md
        https://mira-api.metix.ai/docs/api/institutions/record.md
        https://mira-api.metix.ai/docs/api/query-spec.md
        https://mira-api.metix.ai/docs/reference/errors.md
        https://mira-api.metix.ai/docs/credits.md
        https://mira-api.metix.ai/docs/api/people.md
        https://mira-api.metix.ai/docs/api/contact.md
        https://mira-api.metix.ai/docs/api/companies.md
        https://mira-api.metix.ai/docs/api/jobs.md
        https://platform.metix.ai/llms.txt
```

The same pages are rendered for people at `https://platform.metix.ai/docs`.

## How to call

1. `GET /contract` (or MCP `metix_get_contract`). Build `where` from
   `querySpecByEntity.researcher`, `querySpecByEntity.paper` and
   `querySpecByEntity.institution`. The field lists are closed; a name outside
   the list is refused with `unsupported_query_field`. Use the operators
   `fieldOperators` lists for each field and the values `closedValues` lists
   for `fields`, paper `field` and `type`, and institution `type` (values
   outside those closed lists are refused with `query_spec`).
2. Search. Always send `size`: without it a search returns 100 ids and is
   charged for 100. The response has the ids, `total` (an exact integer below
   100000, otherwise the string `"100000+"`), and `next` while more pages
   remain.
3. `POST` up to 100 of those ids to the matching detail route. Name the fields
   you need in `_source`. `recordFields` in the contract (and each `/record.md`
   page) marks which fields are returned only on request: on researchers,
   `aliases`, `recent_since` and `citations_by_year`; on papers, `abstract` and
   `authors.institution_ids`.
4. On a 4xx, switch on `error_code`; `msg` says what to change. For the full
   explanation, fetch `docs_url` with `.md` added to the path:
   `https://platform.metix.ai/docs/reference/errors#query-refusals` becomes
   `https://platform.metix.ai/docs/reference/errors.md`, and `query-refusals`
   names the section to read.
5. If this file and the live contract disagree, the contract wins.

## A first call

Researchers with papers on KV caching and an h-index of at least 20:

```bash
curl -s https://mira-api.metix.ai/v1/researchers/query \
  -H "Authorization: Bearer $METIX_KEY" -H "Content-Type: application/json" \
  -d '{"where": {"all": [
        {"has_paper": {"any": [
          {"field": "title", "match": "kv cache"},
          {"field": "abstract", "match": "kv cache"}]}},
        {"field": "h_index", "gte": 20}]},
       "size": 10}'
# data.researcher_ids, data.matched_papers, data.total, data.paper_match, data.next

curl -s https://mira-api.metix.ai/entity/v1/researchers/detail-by-id \
  -H "Authorization: Bearer $METIX_KEY" -H "Content-Type: application/json" \
  -d '{"researcher_ids": ["<ids from data.researcher_ids>"],
       "_source": ["id", "name", "latest_affiliation", "affiliations",
                   "h_index", "citations", "metrics_source", "topics"]}'
```

For the next page, send `data.next` back as `after`, with every other field of
the request unchanged apart from `size`.

## Finding people by their papers

`{"has_paper": <conditions>}` takes paper fields. A researcher matches when at
least one of their papers meets all of the conditions. The response adds
`matched_papers`: how many matching papers each person has, in the order of
`researcher_ids`. With the default `order_by` the results are ranked by that
count; with another `order_by` (`h_index`, `citations`, `h_index_recent`, ...)
they are ranked by that instead, and `matched_papers` is still returned.

- `has_paper` is either the whole `where` or one direct condition of the
  top-level `all`, at most once. It cannot sit inside `any`, `not` or another
  scope. Person conditions (metrics, field, affiliations) go next to it in the
  same `all`.
- When the matching papers have more than 65,536 authors in total the search
  is refused with `paper_condition_too_broad`. Narrow the papers (a year range,
  a `field`, a `venue`, a more specific phrase), or send `"paper_match":
  "top"` to use the 5,000 papers that match best (the most cited ones when
  the conditions have no text). With `top`, `matched_papers` counts among
  those 5,000, and `data.paper_match` says which mode answered.
- `top` is a sample, not the full set. Use it to find the leading people,
  not to enumerate everyone: `total` and the lower part of the list can
  differ slightly from one call to the next. Pair it with `order_by` (for
  example `h_index`) to rank the sampled people by a metric.
- `paper_match` is accepted only together with `has_paper`.
- `has_paper` selects papers, and every researcher on a selected paper
  counts. A `has_author` condition inside it (say, an author who signed an
  institution) picks the papers but still credits all of their authors. To
  require that the person themselves signed an institution, put
  `has_affiliation` next to `has_paper` instead.
- To show why someone is on the list, query papers with `researcher_ids` set to
  that person and the same paper conditions.

## Chaining by id

Ids are per dataset: a researcher id sent as a paper id is refused with
`invalid_id`. Chain on ids, not on names.

- **Institution first.** One acronym belongs to several institutions (`MIT`
  matches nine), so resolve it: `/v1/institutions/query` on `acronyms`, `name`
  or `aliases` (other languages, Chinese included), with `country` to narrow,
  then read the records and pick the id. Use it as
  `affiliations.institution.id` inside `has_affiliation`, next to
  `affiliations.last_year` or `affiliations.first_year`, so both conditions hold
  for the same institution. One co-authored paper signed there is enough to
  count, so add `affiliations.paper_count` `gte` 3 or so when you mean people
  who actually worked there. `paper_count` is the total signed there over the
  whole stint; it cannot be limited to a year range, and the record shows
  signatures, not employment dates.
- **A researcher's papers.** `/v1/papers/query` with `researcher_ids` `eq` the
  id, and `order_by` `citations` for the most cited first.
- **A paper's authors.** The paper record's `authors[].researcher.id` goes to
  `/entity/v1/researchers/detail-by-id`. An author without one is a byline name
  this dataset could not match to a person.

People at MIT since 2022 who wrote about KV caching:

```json
{"where": {"all": [
  {"has_paper": {"any": [
    {"field": "title", "match": "kv cache"},
    {"field": "abstract", "match": "kv cache"}]}},
  {"has_affiliation": {"all": [
    {"field": "affiliations.institution.id", "eq": "<MIT's id from the institution search>"},
    {"field": "affiliations.last_year", "gte": 2022}]}}
]}, "size": 25}
```

## Getting better results

- **Search papers, not profile text, for topics.** `headline` and `interests`
  come from a Google Scholar page, which a minority of researchers have.
  `has_paper` on `title` and `abstract` covers everyone with papers. Put both
  in one `any`: `abstract` exists only for papers with an arXiv version.
- **Text matching is literal.** Every word of a `match` must appear, so
  "transformer" does not find a paper titled "Attention Is All You Need". Put
  the phrasings a field actually uses in one `any`. Chinese, Japanese and
  Korean text matches as a phrase.
- **Closed lists are checked.** `fields`, paper `field` and `type`, and
  institution `type` take only the values in `closedValues` (case-sensitive);
  anything else is refused with `query_spec` listing the allowed values.
- **Venues are written many ways.** `venue` is the source's own text, so one
  conference has many spellings ("NeurIPS", "Neural Information Processing
  Systems", "Advances in Neural Information Processing Systems"). Use `any`.
- **Names.** `name` with `eq` compares the whole name after ignoring case,
  accents, punctuation and any part in parentheses, against every known
  spelling of the person. `match` searches the standard name word by word.
  Two people can share a name; check `affiliations` and `topics` before
  treating them as one.
- **Where someone works.** `latest_affiliation` is the institution signed on
  the person's most recent papers. It is not necessarily the current employer,
  and it can rest on a single paper. Read `affiliations`, with `paper_count`
  and `last_year` per institution, before stating where someone works.
- **Metrics come from two sources.** `metrics_source` is `google_scholar`,
  `openalex` or `none`, and the two count differently. Do not compare an
  h-index across sources or present one as the other. The `*_recent` figures
  (`citations_recent`, `h_index_recent`, `i10_index_recent`) come from Google
  Scholar's Recent column only and count from the year in `recent_since`.
- **Bound the years.** A few records carry implausible years, so when you
  filter or sort on `last_paper_year` or a paper's `year`, add an upper bound of
  the current year. Records show such years as null.
- **Count before pulling records.** `size: 1` returns `total`, and an empty
  search is free. A huge total usually means a requirement is missing.

## Same name, different thing

- `fields` on a researcher is a list; `field` on a paper is one value. Both use
  the same 26 research fields in `closedValues`.
- `type` on a paper and `type` on an institution are different closed lists.
- `dblp_key` is a person key (`homepages/...`) on a researcher and a record key
  (`conf/...`, `journals/...`) on a paper. `openalex_id` is an OpenAlex author,
  work or institution id depending on the dataset.
- `citations` on a researcher comes from Google Scholar or OpenAlex (see
  `metrics_source`); on a paper it is the highest any source reports. A
  person's paper citations do not add up to their `citations`.
- `aliases` on an institution are its other names, in other languages too, and
  are good to search. On a researcher they come back only on request, cannot be
  searched, and some are whole bylines with co-authors in them.
- On a paper, `researcher_ids` includes people the byline could not place and,
  occasionally, someone with the same name as an author; `authors[].researcher.id`
  is the byline. List co-authors from `authors`.
- `paper_count` is all of a person's papers, `affiliations[].paper_count` the
  ones signed at one institution, and `matched_papers` the ones matching this
  `has_paper`.

## Local rules

Every call reads `METIX_KEY` from the environment. If it is unset, stop and tell
the user to set it. Do not substitute another variable, and do not search the
machine for a lookalike key.

Never print the key, write it into a file, or include it in a summary.

Researcher records carry no email, phone number or LinkedIn link, and there is
no link from a researcher to a professional profile yet. Contact details are a
people capability: `POST /v1/contact/unlock`, through `metix-people-search`,
for profiles found there. Do not invent a contact route for researchers.

API Credits are charged at 3x the company and job search rates: a query costs
3 API Credits per 25 ids returned (`3 * ceil(ids / 25)`), and a detail call
costs 3 API Credits per 5 records found (`3 * ceil(found / 5)`). `has_paper`
costs nothing extra. Refusals, empty searches and ids not found are free. One
id per request is the expensive way to walk a set; batch.
