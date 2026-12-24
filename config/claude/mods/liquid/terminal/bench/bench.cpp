// GPU time per frame of a Windows Terminal custom pixel shader, measured with D3D11 timestamp queries.
// The setup copies WT 1.25: ps_5_0 with O3, a linear sampler with a border, the cbuffer {Time, Scale, Resolution,
// Background}, and Resolution = the cell grid size. The terminal texture is a fake Claude Code screen.
//   bench.exe <shader.hlsl> [idle|live|empty|check] [adapter substring, default Intel] [frames, default 300]
// check: the live screen, one frame, then the signal cells read back. Exit 0 when the shader took them for the signal
// (a cell's own colour gone), else 1. Use adapter "Basic Render" (WARP) to run it on the CPU.
#include <d3d11.h>
#include <d3dcompiler.h>
#include <dxgi1_2.h>
#include <cstdio>
#include <cwchar>
#include <cstdint>
#include <vector>
#pragma comment(lib, "d3d11.lib")
#pragma comment(lib, "d3dcompiler.lib")
#pragma comment(lib, "dxgi.lib")

static const int CW = 9, CH = 19, COLS = 213, ROWS = 63, TW = 1920, TH = 1200;

static uint32_t hashU(uint32_t x) {
  x ^= x >> 16; x *= 0x7feb352d; x ^= x >> 15; x *= 0x846ca68b; x ^= x >> 16;
  return x;
}

static void cell(std::vector<uint32_t>& px, int cx, int cy, uint32_t bgra) {
  for (int y = 0; y < CH; y++)
    for (int x = 0; x < CW; x++) px[(cy * CH + y) * TW + cx * CW + x] = bgra;
}

int wmain(int argc, wchar_t** argv) {
  if (argc < 2) { fwprintf(stderr, L"usage: bench shader.hlsl [idle|live|empty] [adapter] [frames]\n"); return 2; }
  const wchar_t* mode = argc > 2 ? argv[2] : L"idle";
  const wchar_t* want = argc > 3 ? argv[3] : L"Intel";
  int frames = argc > 4 ? _wtoi(argv[4]) : 300;

  IDXGIFactory1* factory = nullptr;
  CreateDXGIFactory1(__uuidof(IDXGIFactory1), (void**)&factory);
  IDXGIAdapter1* adapter = nullptr;
  for (UINT i = 0; factory->EnumAdapters1(i, &adapter) != DXGI_ERROR_NOT_FOUND; i++) {
    DXGI_ADAPTER_DESC1 d;
    adapter->GetDesc1(&d);
    if (wcsstr(d.Description, want)) { fwprintf(stderr, L"adapter: %s\n", d.Description); break; }
    adapter->Release();
    adapter = nullptr;
  }
  if (!adapter) { fwprintf(stderr, L"no adapter matching %s\n", want); return 2; }

  ID3D11Device* dev = nullptr;
  ID3D11DeviceContext* ctx = nullptr;
  D3D_FEATURE_LEVEL fl = D3D_FEATURE_LEVEL_11_0;
  if (FAILED(D3D11CreateDevice(adapter, D3D_DRIVER_TYPE_UNKNOWN, nullptr, 0, &fl, 1, D3D11_SDK_VERSION, &dev, nullptr, &ctx))) return 3;

  ID3DBlob* blob = nullptr;
  ID3DBlob* err = nullptr;
  if (FAILED(D3DCompileFromFile(argv[1], nullptr, D3D_COMPILE_STANDARD_FILE_INCLUDE, "main", "ps_5_0",
                                D3DCOMPILE_PACK_MATRIX_COLUMN_MAJOR | D3DCOMPILE_OPTIMIZATION_LEVEL3, 0, &blob, &err))) {
    fprintf(stderr, "compile failed: %s\n", err ? (const char*)err->GetBufferPointer() : "?");
    return 4;
  }
  ID3D11PixelShader* ps = nullptr;
  dev->CreatePixelShader(blob->GetBufferPointer(), blob->GetBufferSize(), nullptr, &ps);
  const char* vsSrc =
      "void main(uint id : SV_VertexID, out float4 pos : SV_POSITION, out float2 tex : TEXCOORD) {"
      " tex = float2((id << 1) & 2, id & 2); pos = float4(tex * float2(2, -2) + float2(-1, 1), 0, 1); }";
  ID3DBlob* vsb = nullptr;
  D3DCompile(vsSrc, strlen(vsSrc), "vs", nullptr, nullptr, "main", "vs_5_0", 0, 0, &vsb, nullptr);
  ID3D11VertexShader* vs = nullptr;
  dev->CreateVertexShader(vsb->GetBufferPointer(), vsb->GetBufferSize(), nullptr, &vs);

  // The fake screen: BGRA, premultiplied; alpha 0 on the plain background.
  std::vector<uint32_t> px(TW * TH, 0);
  if (wcscmp(mode, L"empty") != 0) {
    for (int cy = 0; cy < 40; cy++) {
      int len = (int)(hashU(cy * 7 + 1) % 120);
      for (int cx = 0; cx < len; cx++) {
        if (hashU(cy * 977 + cx) % 6 == 0) continue;  // spaces
        for (int y = 4; y < 15; y++)
          for (int x = 1; x < 8; x++)
            if (hashU((cy * CH + y) * 4099 + cx * CW + x) % 3 == 0) px[(cy * CH + y) * TW + cx * CW + x] = 0xFFD9D9D9;
      }
    }
  }
  const bool check = wcscmp(mode, L"check") == 0;
  if (wcscmp(mode, L"live") == 0 || check) {
    // Cell A: r 10, g working 15, b helpers 10 (two helpers). Cell B: r 5, ring byte 0 (no ring). Cells C and D:
    // r 12 and 3, the water clock 0x1234 (72.8 s). Nibbles x 17.
    cell(px, COLS - 1, ROWS - 1, 0xFF000000u | (170u << 16) | (255u << 8) | 170u);
    cell(px, COLS - 2, ROWS - 1, 0xFF000000u | (85u << 16) | (0u << 8) | 0u);
    cell(px, COLS - 3, ROWS - 1, 0xFF000000u | (204u << 16) | (17u << 8) | 34u);
    cell(px, COLS - 4, ROWS - 1, 0xFF000000u | (51u << 16) | (51u << 8) | 68u);
  }
  if (check) {
    // A copy that output scrolled up 6 rows (terminal/pulse): an older clock, 0x0FA0, and working 3, so no colour
    // matches the live cells. The shader must hide it too.
    cell(px, COLS - 1, ROWS - 7, 0xFF000000u | (170u << 16) | (51u << 8) | 0u);
    cell(px, COLS - 2, ROWS - 7, 0xFF000000u | (85u << 16) | (0u << 8) | 0u);
    cell(px, COLS - 3, ROWS - 7, 0xFF000000u | (204u << 16) | (0u << 8) | 255u);
    cell(px, COLS - 4, ROWS - 7, 0xFF000000u | (51u << 16) | (170u << 8) | 0u);
  }
  D3D11_TEXTURE2D_DESC td{};
  td.Width = TW; td.Height = TH; td.MipLevels = 1; td.ArraySize = 1; td.Format = DXGI_FORMAT_B8G8R8A8_UNORM;
  td.SampleDesc.Count = 1; td.Usage = D3D11_USAGE_IMMUTABLE; td.BindFlags = D3D11_BIND_SHADER_RESOURCE;
  D3D11_SUBRESOURCE_DATA sd{px.data(), TW * 4, 0};
  ID3D11Texture2D* term = nullptr;
  dev->CreateTexture2D(&td, &sd, &term);
  ID3D11ShaderResourceView* srv = nullptr;
  dev->CreateShaderResourceView(term, nullptr, &srv);

  td.Usage = D3D11_USAGE_DEFAULT; td.BindFlags = D3D11_BIND_RENDER_TARGET;
  ID3D11Texture2D* target = nullptr;
  dev->CreateTexture2D(&td, nullptr, &target);
  ID3D11RenderTargetView* rtv = nullptr;
  dev->CreateRenderTargetView(target, nullptr, &rtv);

  D3D11_SAMPLER_DESC smp{};
  smp.Filter = D3D11_FILTER_MIN_MAG_MIP_LINEAR;
  smp.AddressU = smp.AddressV = smp.AddressW = D3D11_TEXTURE_ADDRESS_BORDER;
  smp.MaxAnisotropy = 1; smp.ComparisonFunc = D3D11_COMPARISON_ALWAYS; smp.MaxLOD = D3D11_FLOAT32_MAX;
  ID3D11SamplerState* sampler = nullptr;
  dev->CreateSamplerState(&smp, &sampler);

  struct CB { float time, scale, res[2], bg[4]; };
  D3D11_BUFFER_DESC bd{};
  bd.ByteWidth = sizeof(CB); bd.Usage = D3D11_USAGE_DYNAMIC; bd.BindFlags = D3D11_BIND_CONSTANT_BUFFER;
  bd.CPUAccessFlags = D3D11_CPU_ACCESS_WRITE;
  ID3D11Buffer* cb = nullptr;
  dev->CreateBuffer(&bd, nullptr, &cb);

  D3D11_VIEWPORT vp{0, 0, (float)TW, (float)TH, 0, 1};
  ctx->RSSetViewports(1, &vp);
  ctx->OMSetRenderTargets(1, &rtv, nullptr);
  ctx->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLESTRIP);
  ctx->VSSetShader(vs, nullptr, 0);
  ctx->PSSetShader(ps, nullptr, 0);
  ctx->PSSetConstantBuffers(0, 1, &cb);
  ctx->PSSetShaderResources(0, 1, &srv);
  ctx->PSSetSamplers(0, 1, &sampler);

  D3D11_QUERY_DESC qd{D3D11_QUERY_TIMESTAMP_DISJOINT, 0};
  ID3D11Query *disjoint, *t0, *t1;
  dev->CreateQuery(&qd, &disjoint);
  qd.Query = D3D11_QUERY_TIMESTAMP;
  dev->CreateQuery(&qd, &t0);
  dev->CreateQuery(&qd, &t1);

  auto draw = [&](int i) {
    D3D11_MAPPED_SUBRESOURCE m;
    ctx->Map(cb, 0, D3D11_MAP_WRITE_DISCARD, 0, &m);
    CB c{100.0f + i / 59.0f, 1.0f, {(float)(COLS * CW), (float)(ROWS * CH)}, {0.0392f * 0.9f, 0.0392f * 0.9f, 0.0431f * 0.9f, 0.9f}};
    memcpy(m.pData, &c, sizeof c);
    ctx->Unmap(cb, 0);
    ctx->Draw(4, 0);
  };
  if (check) {
    draw(0);
    td.Usage = D3D11_USAGE_STAGING; td.BindFlags = 0; td.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
    ID3D11Texture2D* staging = nullptr;
    dev->CreateTexture2D(&td, nullptr, &staging);
    ctx->CopyResource(staging, target);
    D3D11_MAPPED_SUBRESOURCE m;
    if (FAILED(ctx->Map(staging, 0, D3D11_MAP_READ, 0, &m))) return 5;
    int kept = 0, trail = 0;
    for (int row : {ROWS - 1, ROWS - 7}) {
      for (int k = 1; k <= 4; k++) {
        int x = (COLS - k) * CW + CW / 2, y = row * CH + CH / 2;
        uint32_t in = px[y * TW + x], out = ((const uint32_t*)m.pData)[y * (m.RowPitch / 4) + x];
        printf("%s %c  in %08X  out %08X\n", row == ROWS - 1 ? "cell " : "trail", "ABCD"[k - 1], in, out);
        if (out == in) (row == ROWS - 1 ? kept : trail)++;
      }
    }
    ctx->Unmap(staging, 0);
    printf(kept ? "signal NOT read: %d cells kept their colour\n" : "signal read: all 4 cells hidden\n", kept);
    printf(trail ? "trail NOT hidden: %d cells kept their colour\n" : "trail hidden: all 4 cells\n", trail);
    return kept || trail ? 1 : 0;
  }
  for (int i = 0; i < 30; i++) draw(i);
  ctx->Flush();
  double best = 1e9;
  for (int run = 0; run < 3; run++) {
    ctx->Begin(disjoint);
    ctx->End(t0);
    for (int i = 0; i < frames; i++) draw(i);
    ctx->End(t1);
    ctx->End(disjoint);
    D3D11_QUERY_DATA_TIMESTAMP_DISJOINT dj;
    while (ctx->GetData(disjoint, &dj, sizeof dj, 0) != S_OK) {}
    UINT64 a, b;
    while (ctx->GetData(t0, &a, sizeof a, 0) != S_OK) {}
    while (ctx->GetData(t1, &b, sizeof b, 0) != S_OK) {}
    if (dj.Disjoint) continue;
    double ms = (double)(b - a) / dj.Frequency * 1000.0 / frames;
    if (ms < best) best = ms;
  }
  printf("%.3f ms/frame  %.1f%% of the GPU at 59 Hz\n", best, best * 59.0 / 10.0);
  return 0;
}
