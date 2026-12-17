// Seed snapshot of the public-site prototype dataset.
// Source: public-site/lib/site.ts (D-38 seed source). Vendored into backend/
// so the seed runs self-contained without the sibling public-site folder.
export const company = {
  name: "Excel Abrasives Pvt. Ltd.",
  shortName: "Excel Abrasives",
  legalName: "Excel Abrasives Pvt. Ltd.",
  founded: 1997,
  tagline: "Precision abrasives, engineered to the application.",
  description:
    "Excel Abrasives manufactures diamond, CBN, bonded and coated abrasives in Faridabad, India. Single pass honing tools, grinding wheels, cutting discs and surface finishing products for manufacturers who work to tight tolerances.",
  address: {
    line1: "Plot No. 794, Sector-69",
    line2: "IMT Faridabad 121004",
    region: "Haryana, India",
    full: "Plot No. 794, Sector-69, IMT Faridabad 121004, Haryana, India",
    mapQuery: "Plot No. 794, Sector 69, IMT Faridabad, Haryana 121004, India",
  },
  phone: {
    display: "+91 99903 45695",
    href: "tel:+919990345695",
  },
  whatsapp: {
    display: "WhatsApp us",
    href: "https://wa.me/919990345695",
  },
  email: {
    display: "sales@excelabrasive.com",
    href: "mailto:sales@excelabrasive.com",
  },
  hours: "Monday to Saturday, 9:00 – 18:00 IST",
  url: "https://www.excelabrasive.com",
} as const;

export type Industry = {
  id: string;
  name: string;
  description: string;
  image: string;
  products: string[];
};

export const industries: Industry[] = [
  {
    id: "automotive",
    name: "Automotive",
    description:
      "Cylinder bores, transmission components and engine hardware finished to production tolerances, cycle after cycle.",
    image: "/images/sections/grinding-sparks.jpg",
    products: ["single-pass-honing-tools", "grinding-wheels", "cutting-wheels"],
  },
  {
    id: "aerospace",
    name: "Aerospace",
    description:
      "Actuator bores, hydraulic bodies and structural components where surface integrity is not negotiable.",
    image: "/images/sections/quality.jpg",
    products: ["single-pass-honing-tools", "finish-super-finish-stones"],
  },
  {
    id: "bearings",
    name: "Bearings",
    description:
      "Races and rolling elements ground for roundness, form retention and quiet running at speed.",
    image: "/images/products/grinding-wheels-2.jpg",
    products: ["grinding-wheels", "cbn-diamond-wheels"],
  },
  {
    id: "cutting-tools",
    name: "Cutting tools",
    description:
      "Flutes, edges and inserts ground in hardened steel, carbide and HSS with wheels that hold their form.",
    image: "/images/products/cbn-diamond-wheels.jpg",
    products: ["cbn-diamond-wheels", "mounted-point-wheels"],
  },
  {
    id: "hydraulics",
    name: "Hydraulics",
    description:
      "Cylinder barrels and rod bores honed straight, round and on size in a single pass.",
    image: "/images/products/single-pass-honing-tools.jpg",
    products: ["single-pass-honing-tools", "finish-super-finish-stones"],
  },
  {
    id: "pharmaceutical",
    name: "Pharmaceutical",
    description:
      "Needle cutting and burr-free deburring on thin-wall tubing, at the precision the process demands.",
    image: "/images/products/cutting-wheels-alt.jpg",
    products: ["cutting-wheels", "dcd-wheels"],
  },
  {
    id: "stone",
    name: "Stone & construction",
    description:
      "Granite, concrete, glass and ceramic cut with diamond blades and cup wheels built for the site.",
    image: "/images/products/diamond-cutters.jpg",
    products: ["diamond-cutters", "dcd-wheels"],
  },
  {
    id: "fabrication",
    name: "Metal fabrication",
    description:
      "Weld removal, blending and finishing on stainless, mild steel and aluminium without heat discolouration.",
    image: "/images/sections/hero-sparks.jpg",
    products: ["flap-disc-wheels", "non-woven-wheels", "velcro-psa-disc"],
  },
  {
    id: "woodworking",
    name: "Woodworking",
    description:
      "Sanding, levelling and finishing across solid wood, plywood and coated panels.",
    image: "/images/variants/paper-velcro-disc.png",
    products: ["velcro-psa-disc", "diamond-cutters"],
  },
  {
    id: "restoration",
    name: "Restoration & finishing",
    description:
      "Hand polishing and surface refinement for jewellery, metalwork and delicate restoration.",
    image: "/images/products/polishing-stick.jpg",
    products: ["polishing-stick", "non-woven-wheels"],
  },
];
