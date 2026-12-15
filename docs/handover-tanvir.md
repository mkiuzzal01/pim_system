# DigiFun PIM — Read-Only API Access (Tanvir Shop Integration)

This document describes how to connect the two new shops (`amorubi.com` and
`digifun.store`) to the DigiFun PIM (Product Information Management system).
The API key you will receive is scoped to **read-only** access on products,
categories, brands, stock and prices.

## Base URL

```
https://pim.digifun.store/api
```

All endpoints below are relative to this base URL (except `/img`, which also
lives under `/api`).

## Authentication

The API uses JSON Web Tokens (JWT) passed as a Bearer token in the
`Authorization` header.

```
Authorization: Bearer <<TOKEN_DELIVERED_SEPARATELY>>
```

- The token is valid for **365 days** from issuance.
- The token is bound to a dedicated user `tanvir-shop-integration` with the
  `VIEWER` role — read-only.
- Write requests (`PUT`, `POST`, `DELETE`) on protected resources return
  `403 Forbidden`.
- If the account is deactivated server-side, the token becomes invalid and
  requests will return `401 Unauthorized`.

## Swagger / OpenAPI

Interactive API documentation is available at:

```
https://pim.digifun.store/api/docs
```

Authorize in Swagger UI with your Bearer token to explore endpoints directly.

## Endpoints

### Products

#### `GET /products`
List products with filtering and pagination.

Query parameters:

| Name         | Type    | Description                                               |
|--------------|---------|-----------------------------------------------------------|
| `search`     | string  | Matches `title`, `description`, `internalSku`, `supplierSku`, `ean` (case-insensitive) |
| `supplierId` | string  | Exact match on supplier id (e.g. `dreamlove`, `matterhorn`) |
| `brand`      | string  | Exact match on brand name                                 |
| `isActive`   | boolean | Filter by active flag                                     |
| `minPrice`   | number  | Inclusive lower bound                                     |
| `maxPrice`   | number  | Inclusive upper bound                                     |
| `minStock`   | number  | Only products with stock >= value                         |
| `page`       | number  | Page number, 1-based (default `1`)                        |
| `limit`      | number  | Page size (default `50`)                                  |

Example:

```bash
curl -H "Authorization: Bearer $TOKEN" \
  "https://pim.digifun.store/api/products?isActive=true&limit=2"
```

Example response (shortened):

```json
{
  "items": [
    {
      "id": "a3d6e0d2-1c36-4e5a-9d6a-98e0e29a7d23",
      "title": "Example Product",
      "description": "...",
      "brand": "Example Brand",
      "supplierId": "dreamlove",
      "supplierProductId": "239845",
      "internalSku": "DL-239845",
      "supplierSku": "239845",
      "ean": "8411493123456",
      "price": "39.90",
      "stock": 42,
      "images": ["https://..."],
      "isActive": true,
      "attributes": { "color": "red" },
      "createdAt": "2026-01-01T12:34:56.000Z",
      "updatedAt": "2026-03-10T08:20:00.000Z"
    }
  ],
  "total": 130104,
  "page": 1,
  "limit": 2,
  "totalPages": 65052
}
```

#### `GET /products/:id`
Single product including assigned categories.

```bash
curl -H "Authorization: Bearer $TOKEN" \
  "https://pim.digifun.store/api/products/a3d6e0d2-1c36-4e5a-9d6a-98e0e29a7d23"
```

#### `GET /products/statistics`
Aggregate metrics across the product catalog.

```bash
curl -H "Authorization: Bearer $TOKEN" \
  "https://pim.digifun.store/api/products/statistics"
```

### Categories

#### `GET /categories`
Flat list of all categories with parent/children relations.

```bash
curl -H "Authorization: Bearer $TOKEN" \
  "https://pim.digifun.store/api/categories"
```

Example response (shortened):

```json
[
  {
    "id": "9fe1...",
    "name": "Lingerie",
    "supplierCategory": "Women / Lingerie",
    "path": "Women > Lingerie",
    "parent": null,
    "children": [ { "id": "...", "name": "Bras" } ],
    "createdAt": "...",
    "updatedAt": "..."
  }
]
```

#### `GET /categories/tree`
Hierarchical tree view of all categories.

```bash
curl -H "Authorization: Bearer $TOKEN" \
  "https://pim.digifun.store/api/categories/tree"
```

#### `GET /categories/:id`
Single category including its children and assigned products.

### Brands

There is no dedicated brands endpoint. The `brand` field lives on each
product. To list products by brand:

```bash
curl -H "Authorization: Bearer $TOKEN" \
  "https://pim.digifun.store/api/products?brand=ExampleBrand"
```

To get a de-duplicated list of brands, collect unique `brand` values while
paginating through `/products`.

### Stock (Inventory)

Stock is exposed as the `stock` field (integer) on each product. To get
products with stock above a threshold:

```bash
curl -H "Authorization: Bearer $TOKEN" \
  "https://pim.digifun.store/api/products?minStock=1"
```

### Prices

Prices are exposed as the `price` field (decimal) on each product. To filter
by price range:

```bash
curl -H "Authorization: Bearer $TOKEN" \
  "https://pim.digifun.store/api/products?minPrice=20&maxPrice=80"
```

Country-specific pricing (e.g. CH vs. DE) is not exposed on the Product
entity directly. If you need that, ask the DigiFun team — it is currently
only computed in the Galaxus export pipeline.

### Suppliers

#### `GET /suppliers`
List all suppliers including their `pricingRules` (`multiplier`, `margin`,
`minPrice`). Useful if you want to recompute prices client-side.

```bash
curl -H "Authorization: Bearer $TOKEN" \
  "https://pim.digifun.store/api/suppliers"
```

#### `GET /suppliers/:id`
Single supplier.

### Image Proxy

#### `GET /img`
On-the-fly image processing (aspect-ratio crop, optional background
removal). Response is binary image data with a 24-hour cache header.

Query parameters:

| Name               | Type    | Description                                               |
|--------------------|---------|-----------------------------------------------------------|
| `url`              | string  | Source image URL (required)                               |
| `ratio`            | string  | Aspect ratio (e.g. `1:1`, `3:4`; default `1:1`)           |
| `target`           | string  | Platform hint (`aboutyou` forces `3:4`)                   |
| `removeBackground` | boolean | `true`/`1` to remove background                           |

Example (embed as `<img src=...>` directly):

```
https://pim.digifun.store/api/img?url=https://cdn.example.com/p.jpg&ratio=3:4
```

## Pagination

All paginated endpoints return the same envelope:

```json
{
  "items": [ ... ],
  "total": 130104,
  "page": 1,
  "limit": 50,
  "totalPages": 2603
}
```

Iterate by incrementing `page` until `page > totalPages`.

## Rate Limits

No rate limits are enforced at the time of writing. Please keep request
volume reasonable (a few requests per second is fine). If you need to do a
full catalog sync, prefer paging through `/products?limit=200` rather than
many small requests.

## CORS

If you call the API from a browser (not server-to-server), your shop origin
must be added to the `CORS_ORIGINS` allowlist on the PIM side. Let the
DigiFun team know the exact origin (scheme + host + port).

## Write Protection

This token has the `VIEWER` role. Attempts to call write endpoints — e.g.:

```bash
curl -X PUT -H "Authorization: Bearer $TOKEN" \
  -d '{"title":"x"}' \
  "https://pim.digifun.store/api/products/<id>"
```

will return:

```
HTTP/1.1 403 Forbidden
{"statusCode":403,"message":"Insufficient role","error":"Forbidden"}
```

This is by design. If you need write access for a specific use case, reach
out to the DigiFun team — we will either extend permissions or expose a
dedicated endpoint.

## Revocation

If the token is leaked or needs to be rotated, the DigiFun team will:

1. Deactivate the user (`isActive = false`) — the token stops working
   immediately (`401 Unauthorized`).
2. Issue a fresh token.

## Contact

For access issues, CORS changes, or additional endpoints contact:

- Email: patrick.bussmann@bussmann-it.de
