/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  experimental: {
    serverComponentsExternalPackages: ['mammoth', 'pdfjs-dist'],
  },
  /** 制作页拉取即梦 m3u8 分片时，部分 CDN 会因 Referer 拒流；限制在项目页降低黑屏概率 */
  async headers() {
    return [
      {
        source: "/project/:path*",
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
      },
    ];
  },
};

export default nextConfig;
