import «srs-core.types»

/-- The cards already in review or learning, in order. -/
def reviewed (cards : Array QueueCard) : Array QueueCard := cards.filter (·.state.phase ≠ .new)

def newCards (cards : Array QueueCard) : Array QueueCard := cards.filter (·.state.phase = .new)

def firstNewCards (cards : Array QueueCard) (limit : Nat) : Array QueueCard := (newCards cards).extract 0 limit

theorem filter_of_new {cards : Array QueueCard} (h : ∀ c ∈ cards, c.state.phase = .new) :
    reviewed cards = #[] ∧ newCards cards = cards := by
  constructor
  · simpa [reviewed, Array.filter_eq_empty_iff] using h
  · simpa [newCards, Array.filter_eq_self] using h

theorem new_of_mem_first {cards : Array QueueCard} {limit : Nat} :
    ∀ c ∈ firstNewCards cards limit, c.state.phase = .new := by
  intro c hc
  obtain ⟨i, _, rfl⟩ := Array.mem_extract_iff_getElem.mp hc
  have h := Array.getElem_mem (xs := newCards cards) (i := 0 + i) (by grind)
  simpa using (Array.mem_filter.mp h).2

theorem newCardsLast_eq (due : Array QueueCard) (limit : Nat) :
    Pure.newCardsLast due limit = reviewed due ++ firstNewCards due limit := rfl
