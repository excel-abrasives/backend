// Seed snapshot of the public-site prototype dataset.
// Source: public-site/lib/products.ts (D-38 seed source). Vendored into backend/
// so the seed runs self-contained without the sibling public-site folder.
export type CategoryId = "precision" | "cutting" | "finishing";

export type Category = {
  id: CategoryId;
  index: string;
  name: string;
  short: string;
  blurb: string;
};

export const categories: Category[] = [
  {
    id: "precision",
    index: "01",
    name: "Precision Machining",
    short: "Precision",
    blurb:
      "Honing, superfinishing and grinding tools that hold bore geometry, form and surface integrity.",
  },
  {
    id: "cutting",
    index: "02",
    name: "Cutting & Grinding",
    short: "Cutting",
    blurb:
      "Bonded wheels, depressed-centre discs and diamond blades for metal, stone, glass and composites.",
  },
  {
    id: "finishing",
    index: "03",
    name: "Surface Finishing",
    short: "Finishing",
    blurb:
      "Non-woven, flap and coated abrasives for blending, deburring, cleaning and polish.",
  },
];

export type SpecTable = {
  title?: string;
  columns: string[];
  rows: string[][];
  note?: string;
};

export type SpecGroup = {
  title?: string;
  rows: { label: string; value: string }[];
};

export type Variant = {
  id: string;
  name: string;
  group?: string;
  description: string;
  features?: string[];
  image?: string;
  specs?: SpecGroup;
  tables?: SpecTable[];
  note?: string;
};

export type Product = {
  slug: string;
  index: string;
  name: string;
  category: CategoryId;
  tagline: string;
  summary: string;
  intro: string[];
  highlights: string[];
  facts: { label: string; value: string }[];
  applications: string[];
  image: string;
  /** Product photography with a dark background, presented on a dark plate. */
  imageTone?: "dark";
  altImage?: string;
  variants: Variant[];
  closeNote?: string;
  seo: { title: string; description: string };
};

export const products: Product[] = [
  {
    slug: "single-pass-honing-tools",
    index: "01",
    name: "Single Pass Honing Tools",
    category: "precision",
    tagline: "Bore geometry finished in a single stroke.",
    summary:
      "Diamond-plated and stone mandrels that take a bore from roughed out to finished in one pass, without a second setup.",
    intro: [
      "Single pass honing completes the bore in one stroke of the tool. Instead of the multi-stroke cycle of conventional honing, a pre-sized mandrel carries the full abrasive length needed to correct geometry and deliver the finish in a single pass. The bore comes out round, straight and on size, with cycle times measured in seconds rather than minutes.",
      "Every mandrel is built around the part, not around a catalogue. Diameter, abrasive length, stone grade, expansion and mounting are specified from your bore size, material, stock allowance and finish target. Diamond-plated mandrels suit high-volume production; vitrified and resin-bonded stones suit softer materials and finer finishes.",
    ],
    highlights: [
      "Geometry and finish corrected in a single pass",
      "Diamond-plated or bonded stone abrasives",
      "Roundness, straightness and taper under control",
      "Mandrels matched to your spindle and fixture",
    ],
    facts: [
      { label: "Process", value: "Single pass honing" },
      { label: "Abrasive", value: "Diamond-plated or vitrified stone" },
      { label: "Corrects", value: "Roundness, straightness, taper, size" },
      { label: "Mounting", value: "Built to your machine interface" },
    ],
    applications: [
      "Engine cylinder bores",
      "Hydraulic cylinder barrels",
      "Connecting rod bores",
      "Fuel injection and pump bodies",
      "Aerospace actuator bores",
      "Compressor and pump housings",
    ],
    image: "/images/products/single-pass-honing-tools.jpg",
    altImage: "/images/products/single-pass-honing-tools-alt.jpg",
    variants: [
      {
        id: "diamond-plated",
        name: "Diamond-plated mandrels",
        description:
          "A single-layer diamond coating on a precision-machined steel body. Built for high-volume lines that need a stable, repeatable bore with minimal tool wear and no dressing cycle.",
        features: [
          "Free-cutting diamond layer for consistent stock removal",
          "Long tool life in hard and abrasive materials",
          "Bore-specific diameter and abrasive length",
          "Custom shank and expansion geometry",
        ],
        specs: {
          title: "Typical specification envelope",
          rows: [
            { label: "Abrasive", value: "Monocrystalline diamond, plated" },
            { label: "Bore range", value: "Built to your part drawing" },
            { label: "Abrasive length", value: "Matched to bore length in one pass" },
            { label: "Body", value: "Hardened and ground steel" },
            { label: "Mounting", value: "Shank, flange or machine-specific interface" },
          ],
        },
      },
      {
        id: "stone",
        name: "Stone-based honing tools",
        description:
          "Vitrified or resin-bonded abrasive stones set in an expanding mandrel. Suited to softer materials, finer surface finishes and applications where a controlled, cool cut matters more than pure removal rate.",
        features: [
          "Vitrified and resin bond options",
          "Grain selected for the workpiece material",
          "Controlled expansion for size and taper",
          "Replaceable stone sets",
        ],
        specs: {
          title: "Typical specification envelope",
          rows: [
            { label: "Abrasive", value: "Aluminium oxide, silicon carbide or CBN" },
            { label: "Bond", value: "Vitrified or resin" },
            { label: "Grit", value: "Selected to the finish target" },
            { label: "Stone set", value: "2 to 8 stones depending on bore size" },
            { label: "Mounting", value: "Built to your machine interface" },
          ],
        },
      },
    ],
    closeNote:
      "Send us the bore drawing, material and required finish. We will come back with a mandrel specification and a trial plan.",
    seo: {
      title: "Single Pass Honing Tools",
      description:
        "Diamond-plated and stone single pass honing mandrels that correct bore geometry and deliver the finish in one stroke. Made to your part drawing in Faridabad, India.",
    },
  },
  {
    slug: "finish-super-finish-stones",
    index: "02",
    name: "Finish & Super Finish Stones",
    category: "precision",
    tagline: "The last few microns, under control.",
    summary:
      "Vitrified stones in aluminium oxide, silicon carbide and ceramic grain for deburring, sizing and superfinishing to a mirror finish.",
    intro: [
      "Finish stones refine what grinding leaves behind: they remove the last few microns, break edges and bring a surface to its final texture. Super finish stones go further, with fine and ultra-fine grits that produce sub-micron surface finishes without altering the base geometry.",
      "We supply mounted and unmounted stones across the full hardness range, in square, rectangular and custom cross-sections. Because the stone has to suit both the material and the motion, grade and grit are selected against your workpiece hardness, contact area and finish target.",
    ],
    highlights: [
      "Aluminium oxide, silicon carbide and ceramic grain",
      "Grits from 80 to 2000",
      "Hardness grades H through M, including induced porosity",
      "Mounted or unmounted, in custom cross-sections",
    ],
    facts: [
      { label: "Grain", value: "Aluminium oxide, silicon carbide, ceramic" },
      { label: "Grit range", value: "80 – 2000" },
      { label: "Bond", value: "Vitrified" },
      { label: "Form", value: "Mounted or unmounted sticks and stones" },
    ],
    applications: [
      "Die and mould polishing",
      "Bearing and raceway finishing",
      "Hydraulic spool and valve lapping",
      "Medical and surgical components",
      "Tool room and die correction",
      "General deburring and edge breaking",
    ],
    image: "/images/products/finish-super-finish-stones.jpg",
    imageTone: "dark",
    altImage: "/images/products/finish-super-finish-stones-2.jpg",
    variants: [
      {
        id: "aluminium-oxide",
        group: "Grain families",
        name: "Aluminium oxide stones",
        description:
          "A mined mineral, processed to grit sizes from 80 to 2000. The crystal has sharp-edged, blocky shapes and the cutting surface renews as it wears, so the stone stays sharp and free of loading. The default choice for steel and general purpose finishing.",
        features: [
          "Sharp, free-cutting grain",
          "Self-renewing cutting surface",
          "White, ceramic and resin-bond variants available",
          "Suited to steel and general purpose work",
        ],
        specs: {
          title: "Options",
          rows: [
            { label: "Grain types", value: "Aluminium oxide, aluminium oxide white, ceramic oxide, resin bond" },
            { label: "Grit sizes", value: "80 – 2000" },
            { label: "Hardness", value: "H ultra soft, I soft, IP induced porosity, J soft medium, K medium, L medium hard, M hard" },
            { label: "Stone sizes", value: '1/4" × 1/4" through 1" × 1"' },
            { label: "Stone lengths", value: '1" – 8"' },
            { label: "Mounting", value: "Mounted or unmounted" },
          ],
        },
      },
      {
        id: "silicon-carbide",
        group: "Grain families",
        name: "Silicon carbide stones",
        description:
          "Harder and more friable than aluminium oxide, with a sharp crystalline structure. It is the right stone for hard, non-ferrous materials, cast iron and extra-fine finishes where a cool cut and a clean breakdown matter.",
        features: [
          "Green and black silicon carbide",
          "Harder and more friable than aluminium oxide",
          "Cool cutting on hard and non-ferrous materials",
          "Extra-fine finishes down to 2000 grit",
        ],
        specs: {
          title: "Options",
          rows: [
            { label: "Grain types", value: "Silicon carbide green, silicon carbide black" },
            { label: "Grit sizes", value: "80 – 2000" },
            { label: "Hardness", value: "H ultra soft, I soft, IP induced porosity, J soft medium, K medium, L medium hard, M hard" },
            { label: "Stone sizes", value: '1/4" × 1/4" through 5/8" × 5/8"' },
            { label: "Stone lengths", value: '1" – 8"' },
            { label: "Mounting", value: "Mounted or unmounted" },
          ],
        },
      },
    ],
    seo: {
      title: "Finish & Super Finish Stones",
      description:
        "Vitrified finish and super finish stones in aluminium oxide, silicon carbide and ceramic grain, 80 to 2000 grit, mounted or unmounted.",
    },
  },
  {
    slug: "cbn-diamond-wheels",
    index: "03",
    name: "CBN & Diamond Wheels",
    category: "precision",
    tagline: "Superabrasives for the materials that fight back.",
    summary:
      "CBN and diamond wheels on premium metal bonds, built to hold form in hardened steel, carbide and non-ferrous grinding.",
    intro: [
      "CBN is the second hardest abrasive known, with a sharp, blocky structure that makes it the practical choice for ferrous materials and selected grades of cast iron. Diamond is the hardest, and dominates where non-ferrous materials and carbide have to be ground without losing form.",
      "Both are supplied on premium metal bonds, in modified standard and blind-hole geometries, with abrasive length and width variations to suit the part. Because superabrasives are specified rather than picked off a shelf, we match grain, grit and bond to your material, stock allowance and finish.",
    ],
    highlights: [
      "Monocrystalline CBN and synthetic or natural diamond",
      "Premium metal bonds for form retention",
      "Modified standard, blind hole and hard tip geometries",
      "Abrasive sections from .039\" to .750\", lengths to 12\"",
    ],
    facts: [
      { label: "Abrasives", value: "CBN, synthetic and natural diamond" },
      { label: "Bond", value: "Premium metal bonds" },
      { label: "Mountings", value: "Steel, aluminium, bronze" },
      { label: "Geometry", value: "Standard, blind hole, hard tip, custom" },
    ],
    applications: [
      "Hardened steel and tool steel grinding",
      "Carbide insert and tool grinding",
      "Bearing race grinding",
      "Camshaft and crankshaft grinding",
      "Ceramic and glass grinding",
      "Aerospace alloy finishing",
    ],
    image: "/images/products/cbn-diamond-wheels.jpg",
    altImage: "/images/products/cbn-diamond-wheels-alt.jpg",
    variants: [
      {
        id: "cbn",
        group: "Superabrasives",
        name: "CBN wheels",
        description:
          "Cubic boron nitride, the second hardest abrasive, in a sharp blocky form. Cost-effective and versatile on ferrous materials, including hardened steels and specific grades of cast iron, where diamond would react with the workpiece.",
        features: [
          "Ideal for ferrous materials and cast iron",
          "Sharp, blocky monocrystalline grain",
          "Metal bond for form retention",
          "Custom abrasive length and width",
        ],
        specs: {
          title: "CBN specification",
          rows: [
            { label: "Grain type", value: "Monocrystalline CBN" },
            { label: "Grit size", value: "Mesh" },
            { label: "Bond", value: "Premium metal bonds" },
            {
              label: "Geometries",
              value: "Modified standard, blind hole, hard tips, abrasive length and width variations",
            },
            { label: "Sections (H × W)", value: '.039" – .750"' },
            { label: "Length", value: 'Up to 12"' },
            { label: "Mountings", value: "Steel, aluminium, bronze" },
          ],
        },
      },
      {
        id: "diamond",
        group: "Superabrasives",
        name: "Diamond wheels",
        description:
          "The hardest abrasive available, from synthetic and natural sources. Diamond holds its edge on non-ferrous materials, carbide, ceramics and glass, and is the standard for form grinding where wheel wear cannot be tolerated.",
        features: [
          "For non-ferrous materials, carbide and ceramics",
          "Synthetic and natural diamond",
          "Micron and mesh grit options",
          "Premium metal bond",
        ],
        specs: {
          title: "Diamond specification",
          rows: [
            { label: "Grain type", value: "Synthetic diamond, natural diamond" },
            { label: "Grit size", value: "Micron 30 – 400, micron 500 – 800" },
            { label: "Bond", value: "Premium metal bonds" },
            {
              label: "Geometries",
              value: "Modified standard, blind hole, hard tips, abrasive length and width variations",
            },
            { label: "Sections (H × W)", value: '.039" – .750"' },
            { label: "Length", value: 'Up to 12"' },
            { label: "Mountings", value: "Steel, aluminium, bronze" },
          ],
        },
      },
    ],
    seo: {
      title: "CBN & Diamond Wheels",
      description:
        "CBN and diamond superabrasive wheels on premium metal bonds for hardened steel, carbide, ceramics and non-ferrous grinding. Custom geometries and mountings.",
    },
  },
  {
    slug: "mounted-point-wheels",
    index: "04",
    name: "Mounted Point Wheels",
    category: "precision",
    tagline: "Small tools. Tight corners.",
    summary:
      "A, B and W shapes on 3 mm and 6 mm shanks for blending, deburring and precision offhand grinding.",
    intro: [
      "Mounted points reach where a full-size wheel cannot. Each shape is tuned to a specific job: A shapes for medium to heavy blending, B shapes for light deburring and polish, W shapes for offhand grinding where control matters as much as removal.",
      "All three are available on 3 mm and 6 mm shanks with a standard 40 mm shank length. Grit and bond are selected against the material being worked, so the point cuts freely instead of smearing or loading.",
    ],
    highlights: [
      "A, B and W shape families",
      "3 mm and 6 mm shank diameters",
      "40 mm standard shank length",
      "Vitrified bond for consistent breakdown",
    ],
    facts: [
      { label: "Shapes", value: "A, B and W" },
      { label: "Shank", value: "3 mm and 6 mm" },
      { label: "Shank length", value: "40 mm standard" },
      { label: "Bond", value: "Vitrified" },
    ],
    applications: [
      "Internal blending and deburring",
      "Die and mould correction",
      "Weld dressing in tight areas",
      "Castings and forging finishing",
      "Tool room work",
      "Precision offhand grinding",
    ],
    image: "/images/products/mounted-point-wheels.jpg",
    altImage: "/images/products/mounted-point-wheels-alt.jpg",
    variants: [
      {
        id: "a-shape",
        group: "Shapes",
        name: "A shape",
        description:
          "The workhorse for medium to heavy duty blending. A shape points carry the stock removal when the geometry is awkward but the finish still has to hold.",
        features: ["Medium to heavy duty blending", "Fast stock removal", "Balanced for low vibration"],
        specs: {
          title: "A shape dimensions",
          rows: [
            { label: "Use", value: 'A" shapes: medium to heavy duty blending' },
            { label: "D, outer diameter", value: "Per shape, with 3 mm or 6 mm shank" },
            { label: "Shank diameter", value: "3 mm and 6 mm" },
            { label: "T, width", value: "40 mm standard shank length" },
          ],
        },
      },
      {
        id: "b-shape",
        group: "Shapes",
        name: "B shape",
        description:
          "A finer touch for light deburring, edge breaking and finishing, including polishing where surface quality matters more than removal.",
        features: ["Light deburring", "Finishing and polishing", "Good access in recessed features"],
        specs: {
          title: "B shape dimensions",
          rows: [
            { label: "Use", value: 'B" shapes: light deburring and finishing / polishing' },
            { label: "D, outer diameter", value: "Per shape, with 3 mm or 6 mm shank" },
            { label: "Shank diameter", value: "3 mm and 6 mm" },
            { label: "T, width", value: "40 mm standard shank length" },
          ],
        },
      },
      {
        id: "w-shape",
        group: "Shapes",
        name: "W shape",
        description:
          "Built for offhand and precision grinding of medium to heavy stock, where the operator needs controlled contact and predictable breakdown.",
        features: ["Offhand grinding", "Medium to heavy stock removal", "Controlled, predictable breakdown"],
        specs: {
          title: "W shape dimensions",
          rows: [
            { label: "Use", value: 'W" shapes: offhand and precision grinding of medium to heavy stock' },
            { label: "D, outer diameter", value: "Per shape, with 3 mm or 6 mm shank" },
            { label: "Shank diameter", value: "3 mm and 6 mm" },
            { label: "T, width", value: "40 mm standard shank length" },
          ],
        },
      },
    ],
    seo: {
      title: "Mounted Point Wheels",
      description:
        "A, B and W shape mounted points on 3 mm and 6 mm shanks for blending, deburring and precision offhand grinding.",
    },
  },
  {
    slug: "grinding-wheels",
    index: "05",
    name: "Grinding Wheels",
    category: "precision",
    tagline: "Bond systems engineered for the grind.",
    summary:
      "Rubber control wheels, centreless grinding wheels and internal grinding wheels, including the EXCEL bond range.",
    intro: [
      "Centreless grinding lives or dies on the bond. Our rubber-bonded control wheels and vitrified centreless wheels are built for bearing, automobile, hydraulic and cutting tool production, where form retention and surface finish have to repeat over long runs.",
      "The EXCEL bond range covers roughing and finishing in the same application, with formulations tuned for higher stock removal or better surface finish. Safety tolerances run to 60 m/s, and internal grinding wheels cover bore diameters from 10 mm to 120 mm.",
    ],
    highlights: [
      "Rubber control wheels with superior form retention",
      "Roughing and finishing centreless wheels",
      "EXCEL bond systems V1035, V2016 and V10X3",
      "Internal grinding from 10 mm to 120 mm bore",
    ],
    facts: [
      { label: "Processes", value: "Centreless, internal and surface grinding" },
      { label: "Bonds", value: "Vitrified, rubber" },
      { label: "Safety", value: "Tolerances up to 60 m/s" },
      { label: "Industries", value: "Bearing, automotive, hydraulic, cutting tools" },
    ],
    applications: [
      "Bearing races and rollers",
      "Automotive shafts and pins",
      "Hydraulic spools and barrels",
      "Cutting tool blanks",
      "Bar grinding",
      "General purpose precision grinding",
    ],
    image: "/images/products/grinding-wheels.jpg",
    altImage: "/images/products/grinding-wheels-2.jpg",
    variants: [
      {
        id: "rubber-control",
        group: "Centreless grinding",
        name: "Rubber control & centreless wheels",
        description:
          "Rubber-bonded control wheels for conventional centreless grinding, made for bearing, automobile, hydraulic and cutting tool production. The rubber bond gives longer wheel life, less frequent dressing and superior form retention.",
        features: [
          "Longer wheel life",
          "Lesser dressing frequency",
          "Superior form retention",
          "Superior surface finish",
        ],
        tables: [
          {
            title: "Application and recommendation",
            columns: ["Application", "Recommended specification"],
            rows: [
              ["All conventional centreless grinding", "A80 R R"],
              ["Fine and precision grinding", "A120 RR"],
              ["Fine and precision grinding", "A150 RR"],
            ],
          },
          {
            title: "Rubber control wheel range",
            columns: ["Abrasive", "Grit size", "Hardness", "Bond", "Dia (mm)", "Thickness (mm)"],
            rows: [["Brown aluminium oxide (A)", "80 – 180", "R – T", "Rubber (R)", "100 – 508", "100 – 350"]],
          },
        ],
      },
      {
        id: "centreless-roughing",
        group: "Centreless grinding",
        name: "Centreless: roughing",
        description:
          "Higher stock removal without sacrificing wheel life. The V1035, V2016 and V10X3 bond systems are free-cutting and cool running, which is what allows the higher removal rates on difficult-to-grind materials.",
        features: [
          "Higher stock removal",
          "Special EXCEL bond for excellent performance",
          "Excellent form retention",
          "Safety tolerances up to 60 m/s",
        ],
        tables: [
          {
            title: "Roughing specifications",
            columns: ["Range", "Specification", "Dia (mm)", "Thickness (mm)", "Product type"],
            rows: [
              ["Value for money", "A463 K5 V1035", "350 – 750", "75 – 250", "Type 1, 5 & 7"],
              ["Value for money", "A463 L5 V1035", "350 – 750", "75 – 250", "Type 1, 5 & 7"],
              ["Value for money", "A463 M5 V1035", "350 – 750", "75 – 250", "Type 1, 5 & 7"],
              ["Value for money", "A463 N5 V1035", "350 – 750", "75 – 250", "Type 1, 5 & 7"],
              ["Value added", "A463 K5 V2016", "350 – 750", "75 – 250", "Type 1, 5 & 7"],
              ["Value added", "A463 L5 V2016", "350 – 750", "75 – 250", "Type 1, 5 & 7"],
              ["Value added", "A463 M5 V2016", "350 – 750", "75 – 250", "Type 1, 5 & 7"],
              ["Value added", "A463 N5 V2016", "350 – 750", "75 – 250", "Type 1, 5 & 7"],
              ["Premium", "A463 K5 V10X3", "350 – 750", "75 – 250", "Type 1, 5 & 7"],
              ["Premium", "A463 L5 V10X3", "350 – 750", "75 – 250", "Type 1, 5 & 7"],
              ["Premium", "A463 M5 V10X3", "350 – 750", "75 – 250", "Type 1, 5 & 7"],
              ["Premium", "A463 N5 V10X3", "350 – 750", "75 – 250", "Type 1, 5 & 7"],
            ],
          },
        ],
      },
      {
        id: "centreless-finishing",
        group: "Centreless grinding",
        name: "Centreless: finishing",
        description:
          "The same bond architecture, tuned for surface finish and productivity. A60 grain with the EXCEL bond gives a cleaner cut, better finish and higher output in the finishing pass.",
        features: [
          "Better surface finish",
          "Special EXCEL bond for excellent performance",
          "Higher productivity and efficiency",
          "Excellent component finish",
        ],
        tables: [
          {
            title: "Finishing specifications",
            columns: ["Range", "Specification", "Dia (mm)", "Thickness (mm)", "Product type"],
            rows: [
              ["Value for money", "A60 K5 V1035", "350 – 750", "75 – 250", "Type 1, 5 & 7"],
              ["Value for money", "A60 L5 V1035", "350 – 750", "75 – 250", "Type 1, 5 & 7"],
              ["Value for money", "A60 M5 V1035", "350 – 750", "75 – 250", "Type 1, 5 & 7"],
              ["Value for money", "A60 N5 V1035", "350 – 750", "75 – 250", "Type 1, 5 & 7"],
              ["Value added", "A60 K5 V2016", "350 – 750", "75 – 250", "Type 1, 5 & 7"],
              ["Value added", "A60 L5 V2016", "350 – 750", "75 – 250", "Type 1, 5 & 7"],
              ["Value added", "A60 M5 V2016", "350 – 750", "75 – 250", "Type 1, 5 & 7"],
              ["Value added", "A60 N5 V2016", "350 – 750", "75 – 250", "Type 1, 5 & 7"],
              ["Premium", "A60 K5 V10X3", "350 – 750", "75 – 250", "Type 1, 5 & 7"],
              ["Premium", "A60 L5 V10X3", "350 – 750", "75 – 250", "Type 1, 5 & 7"],
              ["Premium", "A60 M5 V10X3", "350 – 750", "75 – 250", "Type 1, 5 & 7"],
              ["Premium", "A60 N5 V10X3", "350 – 750", "75 – 250", "Type 1, 5 & 7"],
            ],
          },
        ],
      },
      {
        id: "internal",
        group: "Internal grinding",
        name: "Internal grinding wheels",
        description:
          "Finishing the inside diameter to size and finish is the hard part: the contact area is high and the wheel is small. Both conventional and high-performance specifications are available to suit the bore.",
        features: [
          "Better form retention",
          "Excellent component finish",
          "Less dressing frequency",
          "Bores from 10 mm to 120 mm",
        ],
        tables: [
          {
            title: "Internal grinding specifications",
            columns: ["Range", "Specification", "Dia (mm)", "Thickness (mm)"],
            rows: [
              ["Value added", "SA601 TDV144", "10 – 120", "5 – 75"],
              ["Value added", "55A601 J7 VC500", "10 – 120", "5 – 75"],
              ["Value added", "AA60 K5 V8", "10 – 120", "5 – 75"],
              ["Premium", "3MSB601 J6 V500", "10 – 120", "5 – 75"],
              ["Premium", "71HA601 17 VC500", "10 – 120", "5 – 75"],
            ],
          },
        ],
      },
    ],
    seo: {
      title: "Grinding Wheels",
      description:
        "Rubber control wheels, centreless and internal grinding wheels with the EXCEL bond range. Roughing and finishing specifications for bearing, automotive and tool grinding.",
    },
  },
  {
    slug: "cutting-wheels",
    index: "06",
    name: "Cutting Wheels",
    category: "cutting",
    tagline: "Clean cuts, disc after disc.",
    summary:
      "Type 41 and 27 cut-off wheels with special bond systems for steel, stainless and precision needle cutting.",
    intro: [
      "A cut-off wheel gets one chance per part. Our Type 41 flat and Type 27 depressed-centre wheels use special bond systems that keep the cut free, cool and straight, with the safety margin production work requires.",
      "The range runs from 100 mm hand-held discs to 500 mm stationary wheels, in aluminium oxide and silicon carbide. One application deserves a mention: precision needle cutting for pharmaceutical production, where the wheel has to cut thin-wall tubing cleanly and deburr it in the same pass.",
    ],
    highlights: [
      "Type 41 and Type 27 profiles",
      "100 mm to 500 mm diameters",
      "Special bond systems for cool, free cutting",
      "Needle cutting proven in pharmaceutical production",
    ],
    facts: [
      { label: "Profiles", value: "Type 41 flat, Type 27 depressed centre" },
      { label: "Diameter", value: "100 mm – 500 mm" },
      { label: "Materials", value: "Steel, alloy steel, stainless steel" },
      { label: "Use", value: "Hand-held and stationary machines" },
    ],
    applications: [
      "Metal fabrication and structural steel",
      "Stainless steel sheet and tube",
      "Pharmaceutical needle cutting",
      "Weld preparation and trim cuts",
      "Foundry and casting cleanup",
      "General purpose cut-off work",
    ],
    image: "/images/products/cutting-wheels.jpg",
    altImage: "/images/products/cutting-wheels-alt.jpg",
    variants: [
      {
        id: "steel",
        group: "Metal cutting",
        name: "Steel & alloy steel",
        description:
          "The general purpose range. A special bond system keeps the wheel cutting freely through steel and alloy steel, with high safety and less operator fatigue on long runs.",
        features: ["Special bond system", "Superior cutting action", "High safety", "Less operator fatigue"],
        tables: [
          {
            title: "Steel / alloy steel",
            columns: ["Type", "Dia (D) mm", "Thk (T) mm", "Bore (mm)", "Use on"],
            rows: [
              ["41", "100", "3", "9.5", "Steel / alloy steel"],
              ["41", "100", "3", "12.75", "Steel / alloy steel"],
              ["41", "107", "1.2", "16", "Steel / alloy steel"],
              ["41", "125", "1.2", "22.23", "Steel / alloy steel"],
              ["41", "180", "1", "22.23", "Steel / alloy steel"],
              ["41", "180", "1.5", "22.23", "Steel / alloy steel"],
              ["41", "180", "2", "22.23", "Steel / alloy steel"],
              ["41", "250", "1.5", "22.23", "Steel / alloy steel"],
              ["41", "355", "2.5", "25.4", "Steel / alloy steel"],
              ["41", "355", "3", "25.4", "Steel / alloy steel"],
              ["41", "400", "3", "25.4", "Steel / alloy steel"],
              ["41", "400", "3", "31.75", "Steel / alloy steel"],
              ["41", "500", "3", "40", "Steel / alloy steel"],
              ["41", "500", "5", "40", "Steel / alloy steel"],
            ],
          },
        ],
      },
      {
        id: "stainless",
        group: "Metal cutting",
        name: "Stainless steel",
        description:
          "A grain and bond combination developed for stainless. Free cutting, so the wheel does not glaze or heat the work, with high life and a clean edge.",
        features: ["Special grain and bond combination", "Excellent free cutting action", "High life", "High safety"],
        tables: [
          {
            title: "Stainless / alloy steel",
            columns: ["Type", "Dia (D) mm", "Thk (T) mm", "Bore (mm)", "Use on"],
            rows: [
              ["41", "107", "1.2", "16", "Stainless steel / alloy steel"],
              ["27", "180", "1.5", "22.3", "Stainless steel / alloy steel"],
            ],
          },
        ],
      },
      {
        id: "stainless-heavy",
        group: "Metal cutting",
        name: "Stainless steel: heavy section",
        description:
          "Larger diameters for stationary machines and heavier sections, using the same special bond system with a higher safety margin and less operator fatigue.",
        features: ["Special bond system", "Superior cutting action", "High safety", "Less operator fatigue"],
        tables: [
          {
            title: "Heavy section stainless",
            columns: ["Type", "Dia (D) mm", "Thk (T) mm", "Bore (mm)", "Use on"],
            rows: [
              ["41", "250", "1.5", "22.4", "Stainless steel / alloy steel"],
              ["41", "355", "3", "22.4", "Stainless steel / alloy steel"],
            ],
          },
        ],
      },
    ],
    closeNote:
      "Needle cutting is specified around tube diameter, wall thickness and burr tolerance. Share the drawing and we will recommend the disc and the machine settings.",
    seo: {
      title: "Cutting Wheels",
      description:
        "Type 41 and Type 27 cut-off wheels from 100 mm to 500 mm for steel and stainless, with special bond systems and pharmaceutical needle cutting performance.",
    },
  },
  {
    slug: "dcd-wheels",
    index: "07",
    name: "DCD Wheels",
    category: "cutting",
    tagline: "Depressed centre. Undiluted control.",
    summary:
      "Type 27 depressed centre discs for weld preparation, metal shaping and surface finishing, in aluminium oxide, silicon carbide and zirconia.",
    intro: [
      "The depressed centre puts the grinding face at an angle to the machine spindle, which lets the operator work a flat surface while keeping the body of the disc clear. That geometry is what makes a DCD the right tool for weld preparation and blending.",
      "Our Type 27 discs are built around three abrasive systems: aluminium oxide for steel and alloy steel, silicon carbide for non-ferrous and low alloy work, and zirconia for stainless. Each uses a special grain and bond combination for a free, cool cut with a long working life.",
    ],
    highlights: [
      "Type 27 depressed centre geometry",
      "Aluminium oxide, silicon carbide and zirconia",
      "100 mm to 230 mm diameters",
      "Self-sharpening, vibration-controlled construction",
    ],
    facts: [
      { label: "Profile", value: "Type 27 depressed centre" },
      { label: "Diameter", value: "100 mm – 230 mm" },
      { label: "Abrasives", value: "Aluminium oxide, silicon carbide, zirconia" },
      { label: "Use", value: "Weld prep, blending, shaping, finishing" },
    ],
    applications: [
      "Weld preparation and removal",
      "Metal shaping and chamfering",
      "Surface blending and finishing",
      "Stainless steel fabrication",
      "Non-ferrous and low alloy work",
      "Foundry cleaning",
    ],
    image: "/images/products/dcd-wheels.jpg",
    altImage: "/images/products/dcd-wheels-alt.jpg",
    variants: [
      {
        id: "steel",
        group: "Abrasive systems",
        name: "Steel & alloy steel",
        description:
          "The standard DCD for steel and alloy steel. A special grain and bond combination gives an excellent free cutting action, optimum wheel life and a high safety margin.",
        features: ["Special grain and bond combination", "Excellent free cutting action", "Optimum wheel life", "High safety and consistency"],
        image: "/images/variants/cut-off-wheel.jpg",
        tables: [
          {
            title: "Steel / alloy steel",
            columns: ["Type", "Dia (D) mm", "Thk (T) mm", "Bore (mm)", "Use on"],
            rows: [
              ["27", "100", "4", "16", "Steel / alloy steel"],
              ["27", "100", "6", "16", "Steel / alloy steel"],
              ["27", "125", "5", "22.23", "Steel / alloy steel"],
              ["27", "180", "7", "22.23", "Steel / alloy steel"],
              ["27", "230", "7", "22.23", "Steel / alloy steel"],
            ],
          },
        ],
      },
      {
        id: "silicon-carbide",
        group: "Abrasive systems",
        name: "Silicon carbide",
        description:
          "A very high material removal rate on non-ferrous metals, mild steel and low alloy steel. The grain and bond combination keeps the disc cutting instead of polishing, with good life and a high safety margin.",
        features: ["Special grain and bond combination", "Very high material removal rate", "Good life", "High safety"],
        image: "/images/variants/silicon-carbide-dc.png",
        tables: [
          {
            title: "Silicon carbide",
            columns: ["Type", "Dia (D) mm", "Thk (T) mm", "Bore (mm)", "Use on"],
            rows: [
              ["27", "100", "6", "16", "Non-ferrous / mild steel / low alloy steel"],
              ["27", "125", "5", "22.23", "Non-ferrous / mild steel / low alloy steel"],
              ["27", "180", "7", "22.23", "Non-ferrous / mild steel / low alloy steel"],
            ],
          },
        ],
      },
      {
        id: "zirconia",
        group: "Abrasive systems",
        name: "Zirconia",
        description:
          "Built for stainless steel. A special grain and bond combination delivers a high material removal rate with the wear resistance stainless demands, without discolouring the work.",
        features: ["Special grain and bond combination", "High material removal rate", "Resists wear on stainless", "Cool cutting"],
        image: "/images/variants/zirconia-dc.png",
        tables: [
          {
            title: "Zirconia",
            columns: ["Type", "Dia (D) mm", "Thk (T) mm", "Bore (mm)", "Use on"],
            rows: [
              ["27", "100", "6", "16", "Stainless steel"],
              ["27", "125", "5", "22.23", "Stainless steel"],
              ["27", "180", "7", "22.23", "Stainless steel"],
            ],
          },
        ],
      },
    ],
    seo: {
      title: "DCD Wheels (Depressed Centre Discs)",
      description:
        "Type 27 depressed centre discs in aluminium oxide, silicon carbide and zirconia from 100 mm to 230 mm for weld preparation, blending and metal shaping.",
    },
  },
  {
    slug: "non-woven-wheels",
    index: "08",
    name: "Non Woven Wheels",
    category: "finishing",
    tagline: "Blend, clean and polish without loading.",
    summary:
      "Nylon-fibre non-woven wheels and discs that cut cool, resist loading and work wet or dry.",
    intro: [
      "Non-woven abrasives are built from a three-dimensional web of nylon fibre carrying abrasive grain in a resin bond. The open structure means the wheel conforms to the work, runs cool and does not load or clog, which is why it is the standard for blending and decorative finishing.",
      "Made from premium nylon fibre with a waterproof resin bond, our unitised wheels, polishing wheels and unitised discs can be run wet or dry. Grades from 1-SVF through 8-SVF cover the range from light blending to fine satin finishing.",
    ],
    highlights: [
      "Premium nylon fibre with synthetic abrasive grain",
      "Waterproof resin bond, wet or dry",
      "Does not load or clog",
      "Consistent cut and superior finish",
    ],
    facts: [
      { label: "Construction", value: "Non-woven nylon fibre" },
      { label: "Bond", value: "Synthetic waterproof resin" },
      { label: "Grades", value: "1-SVF, 3-SVF, 5-SVF, 8-SVF" },
      { label: "Use", value: "Bench and right angle grinders" },
    ],
    applications: [
      "Blending scratch patterns from flap and fibre discs",
      "Satin and decorative finishes on metal",
      "Polishing brass, copper and aluminium",
      "Kitchen, cutlery and surgical instruments",
      "Light deburring",
      "Surface defect removal",
    ],
    image: "/images/products/non-woven-wheels.jpg",
    altImage: "/images/products/non-woven-wheels-alt.jpg",
    variants: [
      {
        id: "unitised-wheels",
        group: "Wheel and disc formats",
        name: "Unitised wheels",
        description:
          "For blending and polishing on bench grinders. Red unitised wheels remove surface defects and impart a decorative finish in a single step, with light deburring on the way.",
        features: ["Blending and polishing in one step", "Removes surface defects", "Light deburring", "Cool, load-free cutting"],
        tables: [
          {
            title: "Unitised wheels",
            columns: ["Grades", "Colour", "Size (mm)", "Best suited for"],
            rows: [
              ["1-SVF, 3-SVF", "Red", "150 × 25, 150 × 50", "Blending and polishing brass, copper and mild steel"],
              ["5-SVF, 8-SVF", "Red", "200 × 25, 200 × 50", "Surface defect removal, decorative finishes and light deburring"],
            ],
          },
        ],
      },
      {
        id: "polishing-wheels",
        group: "Wheel and disc formats",
        name: "Polishing wheels",
        description:
          "Grey non-woven wheels for generating satin and decorative finishes on metal, including kitchen, cutlery and surgical applications where a consistent cosmetic finish matters.",
        features: ["Satin finish patterns", "Polishes brass, copper, aluminium, MS and SS", "Consistent cosmetic result", "Wet or dry"],
        tables: [
          {
            title: "Polishing wheels",
            columns: ["Grades", "Colour", "Size (mm)", "Best suited for"],
            rows: [
              ["1-SVF, 3-SVF", "Grey", "150 × 25, 150 × 50", "Generating satin finish patterns on metal"],
              ["5-SVF, 8-SVF", "Grey", "200 × 25, 200 × 50", "Polishing brass, copper, aluminium, MS and SS"],
              ["1-SVF to 8-SVF", "Grey", "300 × 127, 450 × 127", "Kitchen, cutlery and surgical equipment"],
            ],
          },
        ],
      },
      {
        id: "unitised-disc",
        group: "Wheel and disc formats",
        name: "Unitised discs",
        description:
          "For right angle grinders. The disc blends the scratch lines left by flap and fibre discs, then polishes, without cutting into the base material.",
        features: ["Blends flap and fibre disc scratch lines", "For right angle grinders", "Blend and polish in one pass", "Does not alter base material"],
        tables: [
          {
            title: "Unitised discs",
            columns: ["Grades", "Colour", "Size (mm)", "Best suited for"],
            rows: [
              ["1-SVF, 3-SVF", "Grey / red", "100 × 13 × 16", "Blending scratch lines from flap and fibre discs"],
              ["5-SVF, 8-SVF", "Grey / red", "100 × 13 × 16", "Blending and polishing brass, copper and mild steel"],
            ],
          },
        ],
      },
    ],
    seo: {
      title: "Non Woven Wheels",
      description:
        "Non-woven unitised wheels, polishing wheels and discs in nylon fibre with waterproof resin bond. Blend, deburr and polish without loading, wet or dry.",
    },
  },
  {
    slug: "flap-disc-wheels",
    index: "09",
    name: "Flap Disc & Wheels",
    category: "finishing",
    tagline: "Weld removal that finishes as it cuts.",
    summary:
      "Zirconia, aluminium oxide and brown aluminium flap discs in Type 27 and 29 for weld blending, deburring and finishing.",
    intro: [
      "A flap disc does two jobs at once: it removes the weld and leaves a finish behind, which is why it has largely replaced the grinding wheel and sanding disc sequence in fabrication. The layered abrasive flaps wear away to expose fresh grain, so the cut stays consistent to the end of the disc.",
      "Zirconia covers heavy weld removal on stainless without discolouration. Aluminium oxide handles medium duty blending across mixed metals. Brown aluminium is the light duty choice for wood, glass and low carbon steel.",
    ],
    highlights: [
      "Zirconia, aluminium oxide and brown aluminium",
      "Type 27 and Type 29 configurations",
      "Grits from 36 to 120",
      "Cool cutting without discolouration",
    ],
    facts: [
      { label: "Types", value: "Type 27 flat, Type 29 conical" },
      { label: "Abrasives", value: "Zirconia, aluminium oxide" },
      { label: "Grits", value: "36, 60, 80, 120" },
      { label: "Diameter", value: "100 mm and 125 mm" },
    ],
    applications: [
      "Weld removal and blending",
      "Stainless steel sheet metal",
      "CRCA sheet finishing",
      "Deburring and edge breaking",
      "Wood and glass finishing",
      "Casting cleanup",
    ],
    image: "/images/products/flap-disc-wheels.jpg",
    altImage: "/images/products/flap-disc-wheels-alt.jpg",
    variants: [
      {
        id: "zirconia",
        group: "Abrasive types",
        name: "Zirconia flap discs",
        description:
          "The heavy duty choice for stainless steel sheet metal. Type 27 and 29 discs engineered for robust weld removal and precise blending, with a cool cut that leaves no discolouration.",
        features: ["Heavy weld removal", "Cool cutting, no discolouration", "Type 27 and 29", "Long life on stainless"],
        image: "/images/variants/flap-disc.jpg",
        tables: [
          {
            title: "Zirconia",
            columns: ["Grit", "Dia (mm)", "Bore (mm)", "Best suited for"],
            rows: [
              ["36, 60, 80, 120", "100", "16", "Stainless steel, CRCA sheets, high and low"],
              ["36, 60, 80, 120", "125", "22", "Stainless steel, CRCA sheets, high and low"],
            ],
          },
        ],
      },
      {
        id: "aluminium-oxide",
        group: "Abrasive types",
        name: "Aluminium oxide flap discs",
        description:
          "The medium duty workhorse. Effective weld removal and blending on stainless, low carbon steel and castings, with a smooth, polished finish at the end of the pass.",
        features: ["Medium duty weld removal", "Blends and finishes", "Stainless, low carbon and castings", "Consistent cut"],
        tables: [
          {
            title: "Aluminium oxide",
            columns: ["Grit", "Dia (mm)", "Bore (mm)", "Best suited for"],
            rows: [
              ["36, 60, 80, 120", "100", "16", "Stainless steel, low carbon steel, casting"],
              ["36, 60, 80, 120", "125", "22", "Stainless steel, low carbon steel, casting"],
            ],
          },
        ],
      },
      {
        id: "brown-aluminium",
        group: "Abrasive types",
        name: "Brown aluminium flap discs",
        description:
          "For light duty precision work on wood, stainless steel, low carbon steel and glass. Aluminium oxide grain in a construction that cuts cool and prevents discolouration.",
        features: ["Light duty precision work", "Wood, glass and low carbon steel", "Cool cutting", "Grits 60 to 120"],
        tables: [
          {
            title: "Brown aluminium",
            columns: ["Grit", "Dia (mm)", "Bore (mm)", "Best suited for"],
            rows: [["60, 80, 120", "100", "16", "Wood, stainless steel, low carbon steel, glass"]],
          },
        ],
      },
    ],
    seo: {
      title: "Flap Disc & Wheels",
      description:
        "Zirconia, aluminium oxide and brown aluminium flap discs in Type 27 and 29 for weld removal, blending and finishing from 36 to 120 grit.",
    },
  },
  {
    slug: "velcro-psa-disc",
    index: "10",
    name: "Velcro & PSA Disc",
    category: "finishing",
    tagline: "A fresh edge in seconds.",
    summary:
      "Hook-and-loop and pressure-sensitive discs, plus fibre discs, for fast grit changes on wood, metal, putty and glass fibre.",
    intro: [
      "Coated abrasives only work if the operator actually changes the disc when the grit changes. Hook-and-loop backing makes that a two-second job, and pressure-sensitive adhesive holds flat on a backing pad without slipping or lifting under heat.",
      "The range covers paper and cloth Velcro discs, paper PSA discs and resin fibre discs in aluminium oxide and zirconia. Holes are punched for dust extraction where the machine supports it, and grits run from 24 to 400 across the family.",
    ],
    highlights: [
      "Hook-and-loop and PSA backings",
      "Dust extraction hole patterns",
      "Aluminium oxide and zirconia grain",
      "Grits from 24 to 400",
    ],
    facts: [
      { label: "Backings", value: "Velcro (hook and loop), PSA, fibre" },
      { label: "Abrasives", value: "Aluminium oxide, zirconia" },
      { label: "Grit range", value: "24 – 400" },
      { label: "Diameter", value: "90 mm – 230 mm" },
    ],
    applications: [
      "Wood and plywood sanding",
      "Wall, putty and drywall preparation",
      "Metal preparation and blending",
      "Glass fibre and composite finishing",
      "Auto ancillary surface prep",
      "Weld dressing with fibre discs",
    ],
    image: "/images/products/velcro-psa-disc.jpg",
    altImage: "/images/products/velcro-psa-disc-alt.jpg",
    variants: [
      {
        id: "paper-velcro",
        group: "Velcro discs",
        name: "Paper Velcro discs",
        description:
          "Aluminium oxide on paper, with hook-and-loop backing for fast changes. Five-hole and plain versions cover wood, glass fibre, wall and metal preparation, from 60 to 400 grit.",
        features: ["Fast disc changes", "Dust extraction hole patterns", "For wood, glass fibre, wall and metal", "Grits 60 to 400"],
        image: "/images/variants/paper-velcro-disc.png",
        tables: [
          {
            title: "Paper Velcro",
            columns: ["Grit", "Dia (mm)", "No. of holes", "Best suited for"],
            rows: [
              ["60, 80, 120, 150, 180, 220", "125", "5", "Wood, glass fibre, wall, metal"],
              ["60, 80, 120, 150, 180, 220, 320, 400", "150", "6", "Wood, glass fibre, wall, metal"],
              ["60, 80, 120, 150, 180, 220, 320, 400", "180", "0", "Wood, glass fibre, wall, metal"],
              ["60, 80, 120, 150, 180, 220, 320, 400", "230", "0", "Wood, glass fibre, wall, metal"],
            ],
          },
        ],
      },
      {
        id: "cloth-velcro",
        group: "Velcro discs",
        name: "Cloth Velcro discs",
        description:
          "A cloth backing for heavier material removal and edge work. Aluminium oxide grain on metal, wood and scrapping applications, where paper would tear.",
        features: ["Heavier material removal", "Cloth backing resists tearing", "For metal, wood and putty", "Quick change"],
        image: "/images/variants/cloth-velcro-disc.png",
        tables: [
          {
            title: "Cloth Velcro",
            columns: ["Grit", "Dia (mm)", "No. of holes", "Best suited for"],
            rows: [
              ["60, 80, 100, 120", "90", "0", "Wood, wall, metal, putty"],
              ["60, 80, 100, 120", "125", "0", "Wood, wall, metal, putty"],
              ["60, 80, 100, 120", "125", "5", "Wood, wall, metal, putty"],
            ],
          },
        ],
      },
      {
        id: "paper-psa",
        group: "PSA discs",
        name: "Paper PSA discs",
        description:
          "Pressure-sensitive adhesive holds the disc flat without slipping. A special coating improves durability and reduces heat, which is what makes these the standard for auto ancillary surface preparation.",
        features: ["Heat-resistant adhesive", "Flat, secure hold", "Reduced heat generation", "For wood, wall, metal and putty"],
        image: "/images/variants/paper-psa-disc.png",
        tables: [
          {
            title: "Paper PSA",
            columns: ["Grit", "Dia (mm)", "No. of holes", "Best suited for"],
            rows: [
              ["60, 80, 100, 120", "90", "0", "Wood, wall, metal, putty"],
              ["60, 80, 100, 120", "125", "0", "Wood, wall, metal, putty"],
              ["60, 80, 100, 120", "125", "5", "Wood, wall, metal, putty"],
            ],
          },
        ],
      },
      {
        id: "alcon-fibre",
        group: "Fibre discs",
        name: "ALCON fibre discs",
        description:
          "Aluminium oxide on a resin fibre backing with a close coating, built for weld removal and weld dressing. Effective stock removal with a smooth, refined finish.",
        features: ["Close coating", "Weld removal and dressing", "Resin fibre backing", "Smooth finish"],
        image: "/images/variants/alcon-fibre-disc.png",
        tables: [
          {
            title: "ALCON fibre",
            columns: ["Grit", "Dia (mm)", "No. of holes", "Best suited for"],
            rows: [
              ["24, 36, 60, 80, 100, 120", "100", "16", "Alloy steel, non-ferrous metal, casting"],
              ["24, 36, 60, 80, 100, 120", "125", "22", "Alloy steel, non-ferrous metal, casting"],
              ["24, 36, 60, 80, 100, 120", "180", "23", "Alloy steel, non-ferrous metal, casting"],
            ],
          },
        ],
      },
      {
        id: "zircon-fibre",
        group: "Fibre discs",
        name: "Zircon fibre discs",
        description:
          "Zircon alumina on a fibre backing for heavy weld removal and grinding difficult metals. The grain keeps fracturing to expose a fresh edge, which is why it lasts on stainless.",
        features: ["Heavy weld removal", "Zircon alumina grain", "For stainless and hard-to-grind metals", "Long life"],
        image: "/images/variants/zircon-fibre-disc.png",
        tables: [
          {
            title: "Zircon fibre",
            columns: ["Grit", "Dia (mm)", "No. of holes", "Best suited for"],
            rows: [
              ["24, 36, 60, 80, 100, 120", "100", "16", "Steel, stainless steel, chrome steel, casting, glass fibre"],
              ["24, 36, 60, 80, 100, 120", "125", "22", "Steel, stainless steel, chrome steel, casting, glass fibre"],
              ["24, 36, 60, 80, 100, 120", "180", "23", "Steel, stainless steel, chrome steel, casting, glass fibre"],
            ],
          },
        ],
      },
    ],
    seo: {
      title: "Velcro & PSA Discs",
      description:
        "Hook-and-loop and pressure-sensitive abrasive discs, plus ALCON and zircon fibre discs, from 24 to 400 grit for wood, metal, putty and composites.",
    },
  },
  {
    slug: "diamond-cutters",
    index: "11",
    name: "Diamond Cutters",
    category: "cutting",
    tagline: "Diamond that earns its keep.",
    summary:
      "Segmented, turbo, continuous rim, glass, TCT and vacuum-brazed blades for granite, concrete, glass, ceramic and hardwood.",
    intro: [
      "Diamond tooling is judged on two numbers: how fast it cuts and how long it keeps cutting. Both come down to the diamond, the bond and the segment geometry, which is why our range is organised around the material rather than the machine.",
      "Hot-pressed and laser-welded segments, anti-clog bond systems, turbo rims for concrete, ultra-thin electroplated blades for glass and ceramic, TCT tooth saws for hardwood and vacuum-brazed blades that cut metal, stone and fibre with the same disc.",
    ],
    highlights: [
      "Hot-pressed segments with anti-clog bond systems",
      "Turbo, segmented, continuous rim and electroplated blades",
      "TCT saws for hardwood and hot-press plywood",
      "Vacuum-brazed multi-purpose blades",
    ],
    facts: [
      { label: "Blade types", value: "Segmented, turbo, rim, electroplated, TCT, vacuum brazed" },
      { label: "Diameter", value: "75 mm – 355 mm" },
      { label: "Materials", value: "Granite, concrete, glass, ceramic, wood, metal" },
      { label: "Bore", value: "20 mm, 22.23 mm, 25.4 mm, 50 mm" },
    ],
    applications: [
      "Granite and stone cutting",
      "Concrete and reinforced concrete",
      "Glass and ceramic tile",
      "Hardwood and hot-press plywood",
      "Multi-material site work",
      "Stone carving and edge profiling",
    ],
    image: "/images/products/diamond-cutters.jpg",
    altImage: "/images/products/diamond-cutters-alt.jpg",
    variants: [
      {
        id: "plus-segmented",
        group: "Stone & granite",
        name: "Excel Plus segmented saw",
        description:
          "The super premium segmented blade. 100% hot-pressed with an anti-clog bond system and high-premium treated diamonds, for effortless fast cutting in the hardest granite.",
        features: [
          "100% hot press",
          "Anti-clog bond system",
          "Long life",
          "High premium treated diamonds",
          "Effortless fast cutting",
        ],
        tables: [
          {
            title: "Excel Plus segmented",
            columns: ["Type", "Dia (D) mm", "Thk (T) × Segment height (H)", "Bore (mm)", "Use on"],
            rows: [["Segmented", "105", "1.8 × 8", "20", "Super hard granite and stone"]],
          },
        ],
      },
      {
        id: "plus-rim",
        group: "Stone & granite",
        name: "Excel Plus continuous rim",
        description:
          "A continuous rim gives a cleaner edge than a segmented blade. Hot-pressed with the same treated diamond and anti-clog bond, for chip-sensitive cuts in hard granite.",
        features: ["100% hot press", "Anti-clog bond system", "Long life", "High premium treated diamonds"],
        tables: [
          {
            title: "Excel Plus continuous rim",
            columns: ["Type", "Dia (D) mm", "Thk (T) × Segment height (H)", "Bore (mm)", "Use on"],
            rows: [["Rim", "110", "2 × 10", "20", "Super hard granite and stone"]],
          },
        ],
      },
      {
        id: "jumbo",
        group: "Stone & granite",
        name: "Jumbo segment saw",
        description:
          "A 15 mm jumbo segment with advanced hot pressing, built for output. Fine finish and ultra-smooth cutting at production volumes, with a 1000 running-feet reference output.",
        features: [
          "100% advanced hot press",
          "1000 RFT record output",
          "Fine finish",
          "15 mm jumbo segment",
          "Ultra smooth cutting",
        ],
        tables: [
          {
            title: "Jumbo segment",
            columns: ["Type", "Dia (D) mm", "Thk (T) × Segment height (H)", "Bore (mm)", "Use on"],
            rows: [["Segmented", "110", "1.7 × 1.5", "20", "Super hard granite and stone"]],
          },
        ],
      },
      {
        id: "speed-long-life",
        group: "Stone & granite",
        name: "Speed long life",
        description:
          "Three times the life of a normal saw on abrasive material and medium-hard stone. Anti-wear bond and special coated diamond grains keep the segment cutting instead of polishing.",
        features: [
          "100% hot press",
          "Anti-wear bond system",
          "Long life: 3 times a normal saw",
          "Special coated diamond grains",
        ],
        tables: [
          {
            title: "Speed long life",
            columns: ["Type", "Dia (D) mm", "Thk (T) × Segment height (H)", "Bore (mm)", "Use on"],
            rows: [["Segmented", "110", "1.8 × 10", "20", "Abrasive material and medium hard stone"]],
          },
        ],
      },
      {
        id: "bullet",
        group: "Stone & granite",
        name: "Premium Bullet turbo",
        description:
          "A unique turbo rim with premium diamond grits and a fast-cutting bond. The turbo geometry is the general purpose choice for granite and concrete.",
        features: ["Unique turbo design", "Fast cutting bond", "Premium diamond grits"],
        image: "/images/variants/bullet.jpg",
        tables: [
          {
            title: "Premium Bullet",
            columns: ["Type", "Dia (D) mm", "Thk (T) × Segment height (H)", "Bore (mm)", "Use on"],
            rows: [
              ["Turbo", "105", "1.8 × 8", "20", "Granite and concrete"],
              ["Turbo", "110", "1.8 × 10", "20", "Granite and concrete"],
              ["Turbo", "125", "2.0 × 10", "22.23", "Granite and concrete"],
              ["Turbo", "150", "2.0 × 10", "22.23", "Granite and concrete"],
              ["Turbo", "200", "2.0 × 10", "22.23", "Granite and concrete"],
            ],
          },
        ],
      },
      {
        id: "glass",
        group: "Glass & ceramic",
        name: "Speed glass cutting saw",
        description:
          "An ultra-thin electroplated blade for glass, ceramic and POP. At 0.9 mm thick with a laser-cut body and premium diamond coating, it cuts with a clean edge and minimal chipping.",
        features: [
          "Ultra thin body, 0.9 mm",
          "Laser cutting quality",
          "High quality premium diamond coating",
          "For glass, ceramic and POP",
        ],
        tables: [
          {
            title: "Glass cutting saw",
            columns: ["Type", "Dia (D) mm", "Thk (T) × Segment height (H)", "Bore (mm)", "Use on"],
            rows: [["Electroplated", "100", "0.8 × 20", "20", "Glass, ceramic and POP"]],
          },
        ],
      },
      {
        id: "edge",
        group: "Edge & carving",
        name: "Excel Plus diamond saw",
        description:
          "Edge cutting on hard granite, where the blade has to stay straight through a deep cut. Treated diamond grits and a soft-cutting bond give chip-free edges and the longest life in the range.",
        features: ["Treated diamond grits", "Soft cutting for hard granite", "Chip-free edges", "Longest life"],
        tables: [
          {
            title: "Excel Plus edge cutting",
            columns: ["Type", "Dia (D) mm", "Thk (T) × Segment height (H)", "Bore (mm)", "Use on"],
            rows: [["Segmented", "355", "3.2 × 9", "50", "Hard granite"]],
          },
        ],
      },
      {
        id: "cup-wheels",
        group: "Edge & carving",
        name: "Speed cup wheels",
        description:
          "For carving, shaping and grinding stone. Larger diamond grits, an ultra-fast grinding bond and a balanced body that keeps vibration out of the finish.",
        features: ["Larger diamond grits", "Ultra fast grinding", "Vibration-free balanced body", "Longest life"],
        image: "/images/variants/buffing-wheels.jpg",
        tables: [
          {
            title: "Speed cup wheels",
            columns: ["Type", "Dia (D) mm", "Thk (T) mm", "Bore (mm)", "Use on"],
            rows: [
              ["Segmented", "75", "2.5", "20", "Granite"],
              ["Segmented", "100", "2.5", "20", "Granite"],
            ],
          },
        ],
      },
      {
        id: "gold-tct",
        group: "Wood",
        name: "Excel Gold TCT saw",
        description:
          "Tungsten carbide teeth instead of diamond, for wood. High-density alloy tips, CNC-profiled cutting edges and a fast, clean finish in hardwood and hot-press plywood.",
        features: [
          "High density alloy treated tungsten carbide tips",
          "CNC profiled cutting edges",
          "Fast cutting and superior finish",
          "Longer life",
        ],
        tables: [
          {
            title: "Excel Gold TCT",
            columns: ["Type", "Dia (D) mm", "Thk (T) × Teeth", "Bore (mm)", "Use on"],
            rows: [
              ["TCT", "110", "1.8 × 40T", "20", "Hard wood and hot press plywood"],
              ["TCT", "110", "1.8 × 30T", "20", "Hard wood and hot press plywood"],
              ["TCT", "125", "1.8 × 40T", "20", "Hard wood and hot press plywood"],
              ["TCT", "125", "1.8 × 30T", "20", "Hard wood and hot press plywood"],
            ],
          },
        ],
      },
      {
        id: "speed-diamond",
        group: "Multi-material",
        name: "Speed diamond saw",
        description:
          "Premium diamond grits on a segmented body, for fast, chip-free cutting in granite with a long working life.",
        features: ["Premium diamond grits", "Fast cutting", "Chip-free finish", "Long life"],
        tables: [
          {
            title: "Speed diamond",
            columns: ["Type", "Dia (D) mm", "Thk (T) × Segment height (H)", "Bore (mm)", "Use on"],
            rows: [["Segmented", "355", "3.2 × 9", "50", "Granite"]],
          },
        ],
      },
      {
        id: "multi-purpose",
        group: "Multi-material",
        name: "Speed multi-purpose saw",
        description:
          "One blade for metal, stone, concrete and fibre glass. Vacuum brazing bonds the diamond to the steel body so it survives impact and keeps cutting across materials.",
        features: [
          "Cuts metal, stone, concrete and fibre glass",
          "Unique vacuum brazing",
          "Faster cutting",
          "Longer life",
        ],
        tables: [
          {
            title: "Speed multi-purpose",
            columns: ["Type", "Dia (D) mm", "Thk (T) × Segment height (H)", "Bore (mm)", "Use on"],
            rows: [["Vacuum brazed", "350", "2.8 × 3", "25.4", "Metal, stone, concrete, fibre and others"]],
          },
        ],
      },
    ],
    closeNote:
      "Blade selection starts with the material and the machine. Tell us the stone, the saw and the cut depth, and we will specify the segment and bond.",
    seo: {
      title: "Diamond Cutters & Saw Blades",
      description:
        "Segmented, turbo, continuous rim, glass, TCT and vacuum-brazed diamond blades from 75 mm to 355 mm for granite, concrete, glass, ceramic and hardwood.",
    },
  },
  {
    slug: "polishing-stick",
    index: "12",
    name: "Polishing Stick",
    category: "finishing",
    tagline: "A mirror finish, by hand.",
    summary:
      "Bonded polishing sticks for jewellery, restoration and precision metalwork, where the final finish is decided by hand.",
    intro: [
      "Some surfaces cannot be finished by machine. A polishing stick puts controlled abrasive action exactly where the hand directs it, which is why it remains the tool of choice for jewellery, restoration and intricate metalwork.",
      "The stick is a combination of abrasive and bonding agents that wears predictably, conforming to the shape of the work as it polishes. It removes tarnish, blends fine scratches and brings up a mirror finish without rounding the detail that makes the piece.",
    ],
    highlights: [
      "Controlled, hand-directed abrasive action",
      "Removes tarnish and blends fine scratches",
      "Conforms to intricate shapes and detail",
      "For jewellery, metalwork and restoration",
    ],
    facts: [
      { label: "Form", value: "Bonded polishing stick" },
      { label: "Use", value: "Hand polishing and refinement" },
      { label: "Materials", value: "Precious metals, brass, copper, chrome, wood" },
      { label: "Grades", value: "A range of grades and profiles" },
    ],
    applications: [
      "Jewellery finishing and re-polishing",
      "Antique and metal restoration",
      "Chrome and trim refinement",
      "Instrument and fitting finishing",
      "Wood and lacquer touch-up",
      "Fine detail polishing",
    ],
    image: "/images/products/polishing-stick.jpg",
    variants: [],
    closeNote:
      "Tell us the material and the finish you are chasing. We will match the stick grade and compound to the job.",
    seo: {
      title: "Polishing Stick",
      description:
        "Bonded polishing sticks for jewellery, restoration and precision metalwork. Removes tarnish, blends fine scratches and brings up a mirror finish by hand.",
    },
  },
  {
    slug: "segment-abrasives",
    index: "13",
    name: "Segment Abrasives",
    category: "precision",
    tagline: "Blanchard shapes, custom formulations.",
    summary:
      "Abrasive segments for surface, knife and chipper-blade grinding in metric and imperial shapes, with proprietary ceramic grain.",
    intro: [
      "Segments grind where a wheel cannot: large flat surfaces on rotary surface grinders, long knife edges, chipper blades and plate. We hold one of the widest ranges of segment shapes, styles and sizes, in both metric and English dimensions.",
      "The range covers the common Blanchard shapes, knife grinder shapes and shapes for less common European machines. Our proprietary ceramic grain segments are designed to hog off material, which is where they earn their keep on large, high-horsepower plate grinders.",
    ],
    highlights: [
      "Blanchard, knife grinder and European machine shapes",
      "Metric and imperial dimensions",
      "Proprietary ceramic grain for high removal",
      "Custom formulations for specific applications",
    ],
    facts: [
      { label: "Shapes", value: "25 standard profiles listed below" },
      { label: "Units", value: "Inch and metric" },
      { label: "Grain", value: "Aluminium oxide, silicon carbide, ceramic" },
      { label: "Use", value: "Surface, knife and chipper blade grinding" },
    ],
    applications: [
      "Blanchard surface grinding",
      "Machine knife and chipper blade grinding",
      "Steel plate grinding",
      "Aluminium and aircraft alloys",
      "Tool steels and low carbon steels",
      "Cast iron",
    ],
    image: "/images/products/segment-abrasives.jpg",
    altImage: "/images/products/segment-abrasives-2.jpg",
    variants: [
      {
        id: "shapes",
        group: "Standard range",
        name: "Segment shapes and dimensions",
        description:
          "Twenty-five standard profiles, from the Blanchard BL and CD families through to Reform, Gockel and Lumsden machine shapes. Dimensions in inches unless a metric size is shown.",
        features: [
          "Blanchard, knife and European machine profiles",
          "Proprietary ceramic grain available",
          "Custom formulations on request",
          "Metric and imperial dimensions",
        ],
        tables: [
          {
            title: "Segment range",
            columns: ["Shape", "Product", "Approx. weight (lb)", "Width", "Height", "Length", "Area (in²)"],
            rows: [
              ["BL", "BL18", "5.6", '7 1/16"', '1 3/4"', '6"', "11.8"],
              ["BL", "BL20", "5.6", '5 11/16"', '2"', '6"', "10.6"],
              ["BL", "BL42", "19.3", '10 1/8"', '3"', '8"', "29"],
              ["CD", "CD18", "9.0", '11 1/4"', '2 1/4"', '6"', "18.4"],
              ["CD", "CD18-8", "11.1", '11 1/4"', '2 1/4"', '8"', "18.4"],
              ["CD", "CD18XT8", "19.0", '11 1/4"', '3"', '8"', "27.125"],
              ["CD", "CD20", "5.0", '8"', '1 7/8"', '6"', "12.8"],
              ["CD", "CD8", "9.0", '4 3/4"', '1 1/4"', '4"', "—"],
              ["CH", "CH8", "3.4", '4 1/16" / 3 5/16"', '1 1/2"', '8"', "5.3"],
              ["CP", "CP14", "2.6", '5 5/16"', '1 1/2"', '5"', "—"],
              ["EL", "EL450", "2.7", "125 / 85 mm", "35 mm", "150 mm", "—"],
              ["Gockel", "GOCKELG3", "1.3", "95 / 72 mm", "25 mm", "120 mm", "—"],
              ["Gockel", "GOCKELG 100", "5.9", "120 / 106 mm", "41 mm", "250 mm", "7.174"],
              ["Hara", "HARA2", "3.6", '4.19"', '2"', '5 1/2"', "—"],
              ["HM", "HM18", "2.9", '5"', '1 1/2"', '6"', "7"],
              ["Lumsden", "LUMSDEN12", "14.3", '6 5/8" / 4 1/2"', '2 1/4"', '12"', "—"],
              ["NO", "NO18", "3.4", '5"', '1 1/2"', '6"', "6.75"],
              ["NO", "NO18-8", "3.6", '5"', '1 1/2"', '8"', "—"],
              ["NO", "NO18A", "5.2", '5 9/16"', '2 1/4"', '6"', "11.4125"],
              ["Reform", "REFORM300", "1.1", "60 mm", "25 mm", "150 mm", "2.325"],
              ["Reform", "REFORM350", "1.4", "80 mm", "25 mm", "150 mm", "3"],
              ["Reform", "REFORM500", "3.5", "90 mm", "35 mm", "200 mm", "4.8825"],
              ["Reform", "REFORM600", "4.0", "110 mm", "40 mm", "200 mm", "6.82"],
              ["Reform", "REFORM600M", "3.6", "110 mm", "40 mm", "160 mm", "6.82"],
              ["S", "S31", "1.1", "64 / 70 mm", "25 mm", "150 mm", "2.58"],
              ["S", "S32", "3.3", "94 / 103 mm", "38 mm", "180 mm", "5.778"],
              ["S", "S33", "0.6", "60 / 54 mm", "22 mm", "110 mm", "1.94"],
              ["STG", "STG12", "2.8", '5 5/16"', '1 1/4"', '5"', "7.2"],
              ["STG", "STG14", "2.5", '5 5/16"', '1 1/4"', '4"', "6.3"],
              ["STG", "STG16A", "3.6", '6"', '1 1/4"', '5"', "7.2"],
              ["STG", "STG18", "4.8", '6 13/16"', '1 1/2"', '5"', "9.7125"],
            ],
            note: "Dimensions in inches unless shown in mm. Other shapes and custom formulations available on request.",
          },
        ],
      },
    ],
    closeNote:
      "All Excel segments can be custom designed. Share the machine, the material and the finish, and our application engineers will develop the formulation.",
    seo: {
      title: "Segment Abrasives",
      description:
        "Abrasive segments for surface, knife and chipper blade grinding in 25 standard Blanchard, Reform, Gockel and Lumsden shapes, plus custom formulations.",
    },
  },
];
