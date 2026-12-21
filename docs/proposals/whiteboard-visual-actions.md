# Proposal: visual whiteboard actions (graphs and geometry)

| | |
|---|---|
| Status | **Proposed — needs team approval before any shared contract change** |
| Author | Aiman (P04) |
| Reviewers | Kabeer (contract owner, P11), Khizer |
| Affects | `backend/app/contracts/instructor.py` (`WhiteboardAction` union), `contracts/openapi.json`, `frontend/src/lib/api/schema.d.ts`, `backend/app/domains/instructor/replies.py` |

## Why

P02's whiteboard actions (`write_math`, `write_text`, `highlight`, `clear`) cover written working.
The live-instructor goal (see [live-instructor-roadmap.md](live-instructor-roadmap.md)) needs the
AI to answer requests such as "Graph y = x² − 4", "Animate how a changes the parabola" and
"Draw a right-angled triangle". That needs two new **structured** action types. The AI only sends
data; the browser validates it and draws it. No model-generated code is ever run.

## What already exists (no contract change)

- **Frontend renderer registry** (`frontend/src/features/student/whiteboard/visuals/registry.tsx`)
  already validates and draws both proposed types. Until the contract changes, the backend can't
  send them, so today they're reachable only from the student's **Graph** view and from tests.
- **Safe expression parser** (`visuals/expression.ts`): builds a syntax tree and evaluates it
  directly. No `eval`/`Function`; unknown names are rejected.
- Clients already ignore unknown action types, so adding types is backward compatible.

## Proposed contract additions (Pydantic, added to the discriminated union)

```python
class PlotFunctionSpec(ContractModel):
    expression: str = Field(max_length=200, description="Right-hand side in x, e.g. 'a*x^2 - 4'.")
    label: str | None = Field(default=None, max_length=60)

class PlotParameter(ContractModel):
    name: str = Field(pattern=r"^[a-df-wz]$")        # single letter, not x, y or e
    value: float
    min: float
    max: float

class PlotPoint(ContractModel):
    x: float
    y: float
    label: str | None = Field(default=None, max_length=30)

class PlotAnimation(ContractModel):
    parameter: str = Field(pattern=r"^[a-df-wz]$")    # must be one of `parameters`

class PlotFunctionAction(ContractModel):
    type: Literal["plot_function"] = "plot_function"
    action_id: WhiteboardActionId
    title: str | None = Field(default=None, max_length=120)
    functions: list[PlotFunctionSpec] = Field(min_length=1, max_length=3)
    x_range: tuple[float, float] = (-10, 10)
    y_range: tuple[float, float] = (-10, 10)
    parameters: list[PlotParameter] = Field(default_factory=list, max_length=4)
    points: list[PlotPoint] = Field(default_factory=list, max_length=20)
    animate: PlotAnimation | None = None

class GeoPoint(ContractModel):
    id: str = Field(max_length=10)
    x: float = Field(ge=-1, le=11)                   # 0–10 drawing box, y up
    y: float = Field(ge=-1, le=11)
    label: str | None = Field(default=None, max_length=12)

class GeoSegment(ContractModel):
    from_: str = Field(alias="from")
    to: str
    label: str | None = Field(default=None, max_length=12)

class DrawGeometryAction(ContractModel):
    type: Literal["draw_geometry"] = "draw_geometry"
    action_id: WhiteboardActionId
    title: str | None = Field(default=None, max_length=120)
    points: list[GeoPoint] = Field(min_length=1, max_length=26)
    segments: list[GeoSegment] = Field(default_factory=list, max_length=50)
    polygons: list[{"points": list[str]}]            # >= 3 point ids each
    circles: list[{"center": str, "radius": float}]  # radius in (0, 10]
    right_angles: list[{"vertex": str, "a": str, "b": str}]
```

(Exact Pydantic shapes for the last three lists to be written as small models in the PR.)

`highlight` keeps working unchanged: it can target a `plot_function` or `draw_geometry` item in
the same message.

## Backend work after approval (P02 owner)

1. Add the models to the union; `npm run contracts:sync`; add fixtures in
   `contracts/fixtures/instructor/`.
2. Extend `REPLY_SCHEMA` in `replies.py` with `graph` and `geometry` board kinds, and validate
   them server-side the same way as `write_math` (drop invalid items, never fail the reply).
3. Server-side expression check mirroring the frontend parser (allow-listed tokens only).
4. Prompt guidance: when to graph vs. write, keep to ≤ 3 functions and ≤ 4 parameters.
5. Tests for valid/invalid specs and for unchanged behaviour of the existing four actions.

## Open questions for the team

- Is the 0–10 geometry box enough, or do we want named construction steps (for L03 animation)?
- Should graphs record a "student changed parameter" event for learning evidence (P15)?
