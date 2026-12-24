"""Check the HTML and URLs search engines see without executing the application."""
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import unittest
from urllib.parse import urljoin
from xml.etree import ElementTree

from build import dataset_files


ROOT = Path(__file__).resolve().parents[1]
HOME = "https://mehdire61.github.io/climate-hazard-dataset-inventory/"
DIRECTORY = HOME + "datasets/"
CURATOR = "Mehdi Rezaeianzadeh"
REPOSITORY = "https://github.com/mehdire61/climate-hazard-dataset-inventory"


class Page(HTMLParser):
    def __init__(self, html):
        super().__init__()
        self.links = []
        self.canonicals = []
        self.meta = {}
        self.title = []
        self.visible = []
        self.json_blocks = []
        self.in_body = False
        self.collect = None
        self.feed(html)
        self.close()

    def handle_starttag(self, tag, attributes):
        attrs = dict(attributes)
        if tag == "body":
            self.in_body = True
            self.collect = self.visible
        elif tag == "title":
            self.collect = self.title
        elif tag in ("script", "style"):
            self.collect = None
            if tag == "script" and attrs.get("type") == "application/ld+json":
                self.json_blocks.append([])
                self.collect = self.json_blocks[-1]
        elif tag == "a" and "href" in attrs:
            self.links.append(attrs["href"])
        elif tag == "link" and "canonical" in attrs.get("rel", "").lower().split():
            self.canonicals.append(attrs.get("href"))
        elif tag == "meta" and "name" in attrs:
            self.meta.setdefault(attrs["name"].lower(), []).append(attrs.get("content", ""))

    def handle_endtag(self, tag):
        if tag == "body":
            self.in_body = False
        if tag in ("body", "title", "style", "script"):
            self.collect = self.visible if self.in_body else None

    def handle_data(self, data):
        if self.collect is not None:
            self.collect.append(data)

    def schema(self, kind):
        for block in self.json_blocks:
            document = json.loads("".join(block))
            for entity in document.get("@graph", [document]):
                if entity.get("@type") == kind:
                    return entity
        raise AssertionError(f"Missing JSON-LD {kind}")


class SearchDiscovery(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.products = json.loads((ROOT / "data/catalog.json").read_bytes())["products"]
        cls.groups = json.loads((ROOT / "data/hazard_groups.json").read_bytes())
        cls.records = {DIRECTORY + p["product_id"] + ".html" for p in cls.products}

    def assert_indexable(self, page, canonical):
        self.assertEqual(page.canonicals, [canonical])
        self.assertIn(REPOSITORY, page.links, canonical)
        self.assertIn(REPOSITORY + "/issues/new?template=case-feedback.yml", page.links, canonical)
        self.assertTrue(any(page.meta.get("description", [])))
        for name in ("robots", "googlebot", "bingbot"):
            for value in page.meta.get(name, []):
                self.assertFalse({"none", "noindex", "nofollow"} & set(re.split(r"[\s,]+", value.lower())))

    def test_home_and_directory_are_crawlable(self):
        home = Page((ROOT / "index.html").read_text(encoding="utf-8"))
        self.assert_indexable(home, HOME)
        self.assertTrue((ROOT / ".github/ISSUE_TEMPLATE/case-feedback.yml").is_file())
        self.assertIn(REPOSITORY + "/issues/new?template=dataset-correction.yml", home.links)
        self.assertIn(REPOSITORY + "/releases", home.links)
        self.assertIn(CURATOR, " ".join(home.visible))
        homepage = home.schema("CollectionPage")
        self.assertEqual(homepage["author"]["name"], CURATOR)
        self.assertEqual(homepage["mainEntity"]["@id"], DIRECTORY + "#catalog")
        self.assertTrue({DIRECTORY, DIRECTORY + "index.html"} & {urljoin(HOME, link) for link in home.links})

        directory = Page((ROOT / "datasets/index.html").read_text(encoding="utf-8"))
        self.assert_indexable(directory, DIRECTORY)
        self.assertIn(CURATOR, " ".join(directory.visible))
        catalog = directory.schema("DataCatalog")
        self.assertEqual(catalog["creator"]["name"], CURATOR)
        self.assertNotIn("dataset", catalog, "Individual Dataset metadata belongs on each record page.")
        local_links = {urljoin(DIRECTORY, link) for link in directory.links}
        record_links = {url for url in local_links if url.startswith(DIRECTORY) and url.endswith(".html")}
        self.assertEqual(record_links - {DIRECTORY + "index.html"}, self.records)

    def test_every_record_is_readable_and_links_to_the_same_source_and_app_record(self):
        for product in self.products:
            product_id = product["product_id"]
            with self.subTest(product=product_id):
                path = ROOT / "datasets" / (product_id + ".html")
                canonical = DIRECTORY + path.name
                page = Page(path.read_text(encoding="utf-8"))
                self.assert_indexable(page, canonical)
                self.assertIn(product["product_name"], "".join(page.title))
                visible = " ".join(page.visible)
                for field in ("product_name", "provider", "variable"):
                    self.assertIn(product[field], visible, field)
                urls = {urljoin(canonical, link) for link in page.links}
                self.assertIn(product["documentation_url"], urls)
                self.assertIn(product["access_url"], urls)
                fragment = "#inventory?record=" + product_id
                self.assertIn(HOME + "index.html" + fragment, urls)
                self.assertIn((ROOT / "index.html").as_uri() + fragment,
                              {urljoin(path.as_uri(), link) for link in page.links})
                dataset = page.schema("Dataset")
                self.assertEqual(dataset["name"], product["product_name"])
                self.assertEqual(dataset["url"], canonical)
                self.assertEqual(dataset["creditText"], product["provider"])
                self.assertIn(product["provider"], dataset["description"])
                if "provider" in dataset:
                    self.assertIn(dataset["provider"]["@type"], ("Person", "Organization"))
                self.assertNotIn(CURATOR, json.dumps(dataset.get("creator")))
                description_length = len(dataset["description"].strip())
                self.assertGreaterEqual(description_length, 50)
                self.assertLessEqual(description_length, 5000)
                self.assertEqual(dataset["includedInDataCatalog"]["@id"], DIRECTORY + "#catalog")

    def test_sitemap_contains_each_public_page_once(self):
        root = ElementTree.parse(ROOT / "sitemap.xml").getroot()
        ns = "{http://www.sitemaps.org/schemas/sitemap/0.9}"
        self.assertEqual(root.tag, ns + "urlset")
        locations = [node.text for node in root.findall(f"{ns}url/{ns}loc")]
        self.assertCountEqual(locations, {HOME, DIRECTORY} | self.records)

    def test_generated_files_match_the_catalog_and_preserve_literal_text(self):
        for path, content in dataset_files(self.products, self.groups).items():
            with self.subTest(path=path):
                self.assertEqual((ROOT / path).read_bytes(), content.encode("utf-8"))
        sample = dict(self.products[0], product_name='Rain & snow <trace> ("provisional")')
        files = dataset_files([sample, *self.products[1:]], self.groups)
        page = Page(files["datasets/" + sample["product_id"] + ".html"])
        self.assertIn(sample["product_name"], "".join(page.title))
        self.assertIn(sample["product_name"], " ".join(page.visible))
        self.assertEqual(page.schema("Dataset")["name"], sample["product_name"])
