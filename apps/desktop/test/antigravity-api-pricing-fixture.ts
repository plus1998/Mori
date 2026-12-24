export const SAMPLE_MODEL_GARDEN_HTML = `
<html><body>
  <div id="gemini-4">
    <h2>Gemini 4</h2>
    <button role="tab" id="tab-g4-std">Standard Model</button>
    <button role="tab" id="tab-g4-pri">Priority</button>
    <div role="tabpanel" aria-labelledby="tab-g4-std">
      <table>
        <tr>
          <th>Model</th><th>Type</th><th>Region</th>
          <th>Price (/1M tokens)</th><th>Price (/1M tokens) *Cache read</th><th>Price (/1M tokens) Cache write</th>
        </tr>
        <tr><td><div>Gemini 4 Neon</div></td><td>Input (text, image, video, audio)</td><td>Global</td><td>$3.00</td><td>$0.15</td><td>$3.75 ***</td></tr>
        <tr><td></td><td></td><td>Non-global</td><td>$3.30</td><td>$0.165</td><td>$4.125 ***</td></tr>
        <tr><td></td><td>Text output (response and reasoning)</td><td>Global</td><td>$15.00</td><td>N/A</td><td>N/A</td></tr>
        <tr><td></td><td></td><td>Non-global</td><td>$16.50</td><td>N/A</td><td>N/A</td></tr>
        <tr><td>Gemini 4 Hydrogen</td><td>Input (text, image, video, audio)</td><td>Global</td><td>$1.50</td><td>$0.075</td><td>$1.875 ***</td></tr>
        <tr><td></td><td>Text output (response and reasoning)</td><td>Global</td><td>$7.50</td><td>N/A</td><td>N/A</td></tr>
        <tr><td>Gemini Helium</td><td>Input (text, image, video, audio)</td><td>Global</td><td>$1.50</td><td>$0.075</td><td>$1.875 ***</td></tr>
        <tr><td></td><td>Text output (response and reasoning)</td><td>Global</td><td>$7.50</td><td>N/A</td><td>N/A</td></tr>
        <tr><td>Gemini 4 Carbon*<br/>through November 30, 2026</td><td>Input (text, image, video, audio)</td><td>Global</td><td>$2.00</td><td>$0.10</td><td>N/A</td></tr>
        <tr><td></td><td>Text output (response and reasoning)</td><td>Global</td><td>$10.00</td><td>N/A</td><td>N/A</td></tr>
        <tr><td>Gemini 4 Carbon<p>(Starting December 1, 2026),</p><p>Gemini 4 Carbon Cyber Permissive</p></td><td>Input (text, image, video, audio)</td><td>Global</td><td>$4.00</td><td>$0.20</td><td>N/A</td></tr>
        <tr><td></td><td>Text output (response and reasoning)</td><td>Global</td><td>$20.00</td><td>N/A</td><td>N/A</td></tr>
      </table>
      <p>*** Pricing for cache write effective January 12, 2027</p>
    </div>
    <div role="tabpanel" aria-labelledby="tab-g4-pri">
      <table>
        <tr>
          <th>Model</th><th>Type</th><th>Region</th>
          <th>Price (/1M tokens)</th><th>Price (/1M tokens) *Cache read</th><th>Price (/1M tokens) Cache write</th>
        </tr>
        <tr><td>Gemini 4 Neon</td><td>Input (text, image, video, audio)</td><td>Global</td><td>$5.40</td><td>$0.27</td><td>$6.75 ***</td></tr>
        <tr><td></td><td>Text output (response and reasoning)</td><td>Global</td><td>$27.00</td><td>N/A</td><td>N/A</td></tr>
      </table>
    </div>
  </div>
  <div id="gemini-3">
    <h2>Gemini 3</h2>
    <button role="tab" id="tab-g3-std">Standard Model</button>
    <div role="tabpanel" aria-labelledby="tab-g3-std">
      <table>
        <tr>
          <th>Model</th><th>Type</th><th>Region</th>
          <th>Price (/1M tokens) &lt;= 200K input tokens</th>
          <th>Price (/1M tokens) &gt; 200K input tokens</th>
          <th>Price (/1M tokens) &lt;= 200K cached input tokens</th>
          <th>Price (/1M tokens) &gt; 200K cached input tokens</th>
        </tr>
        <tr><td>Gemini 3.1 Pro Preview</td><td>Input (text, image, video, audio)</td><td>Global</td><td>$2.00</td><td>$4.00</td><td>$0.20</td><td>$0.40</td></tr>
        <tr><td></td><td>Text output (response and reasoning)</td><td>Global</td><td>$12.00</td><td>$18.00</td><td>N/A</td><td>N/A</td></tr>
        <tr><td>Gemini 3.8 Flash*<br/>through December 31, 2026</td><td>Input (text, image, video, audio)</td><td>Global</td><td>$0.75</td><td>$0.75</td><td>$0.075</td><td>$0.075</td></tr>
        <tr><td></td><td>Text output (response and reasoning)</td><td>Global</td><td>$3.75</td><td>$3.75</td><td>N/A</td><td>N/A</td></tr>
        <tr><td>Gemini 3.8 Flash<br/>Starting January 1, 2027</td><td>Input (text, image, video, audio)</td><td>Global</td><td>$1.50</td><td>$1.50</td><td>$0.15</td><td>$0.15</td></tr>
        <tr><td></td><td>Text output (response and reasoning)</td><td>Global</td><td>$7.50</td><td>$7.50</td><td>N/A</td><td>N/A</td></tr>
      </table>
    </div>
  </div>
</body></html>
`;

export const SAMPLE_PARTNER_PRICING_HTML = `
<html><body>
  <h2>Anthropic&rsquo;s Claude models</h2>
  <button role="tab" id="tab-p-global">Global</button>
  <button role="tab" id="tab-p-us">US Multi-Region (US)</button>
  <div role="tabpanel" aria-labelledby="tab-p-global">
    <table>
      <tr>
        <th>Model</th><th>Type</th>
        <th>Price (/1M tokens) =&lt; 200K input tokens *</th>
        <th>Price (/1M tokens) &gt; 200K input tokens *</th>
        <th>Price (/1M tokens) =&lt; 100K input tokens **</th>
        <th>Price (/1M tokens) &gt; 100K input tokens **</th>
      </tr>
      <tr><td>Claude Opus 5.6</td><td>Input</td><td>$4.00</td><td>$4.00</td><td></td><td></td></tr>
      <tr><td></td><td>Output</td><td>$20.00</td><td>$20.00</td><td></td><td></td></tr>
      <tr><td></td><td>5m Cache Write</td><td>$5.00</td><td>$5.00</td><td></td><td></td></tr>
      <tr><td></td><td>1h Cache Write</td><td>$8.00</td><td>$8.00</td><td></td><td></td></tr>
      <tr><td></td><td>Cache Hit</td><td>$0.20</td><td>$0.20</td><td></td><td></td></tr>
      <tr><td>Sonnet 5.5</td><td>Input</td><td>$2.00</td><td>$2.00</td><td></td><td></td></tr>
      <tr><td></td><td>Output</td><td>$10.00</td><td>$10.00</td><td></td><td></td></tr>
      <tr><td></td><td>5m Cache Write</td><td>$2.50</td><td>$2.50</td><td></td><td></td></tr>
      <tr><td></td><td>1h Cache Write</td><td>$4.00</td><td>$4.00</td><td></td><td></td></tr>
      <tr><td></td><td>Cache Hit</td><td>$0.10</td><td>$0.10</td><td></td><td></td></tr>
      <tr><td>Opus 5.5</td><td>Input</td><td>$4.00</td><td></td><td></td><td></td></tr>
      <tr><td></td><td>Output</td><td>$20.00</td><td>$20.00</td><td></td><td></td></tr>
      <tr><td></td><td>Cache Hit</td><td>$0.20</td><td>$0.20</td><td></td><td></td></tr>
      <tr><td>Claude Haiku 5.5</td><td>Input</td><td></td><td></td><td>$0.10</td><td>$0.50</td></tr>
      <tr><td></td><td>Output</td><td></td><td></td><td>$0.50</td><td>$2.50</td></tr>
      <tr><td></td><td>Cache Hit</td><td></td><td></td><td>$0.01</td><td>$0.05</td></tr>
    </table>
  </div>
  <div role="tabpanel" aria-labelledby="tab-p-us">
    <table>
      <tr>
        <th>Model</th><th>Type</th>
        <th>Price (/1M tokens) =&lt; 200K input tokens *</th>
        <th>Price (/1M tokens) &gt; 200K input tokens *</th>
      </tr>
      <tr><td>Claude Opus 5.6</td><td>Input</td><td>$4.40</td><td>$4.40</td></tr>
      <tr><td></td><td>Output</td><td>$22.00</td><td>$22.00</td></tr>
    </table>
  </div>
</body></html>
`;
