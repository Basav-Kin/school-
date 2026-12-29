import React, { useEffect, useState } from 'react'
import confetti from 'canvas-confetti'
import { FlaskConical, Play, Volume2, Flag, Lightbulb } from 'lucide-react'
import { api } from '../api.js'
import CartoonTeacherAvatar from '../components/CartoonTeacherAvatar.jsx'
import { AnimatedCounter, ProgressRing, SkeletonBlock, playUiTone } from '../components/DesignSystem.jsx'

export default function TodayScreen({ user, activeChild, onNavigate }) {
  const [standard, setStandard] = useState((activeChild?.std_number || 3) <= 5 ? 3 : 7)
  const [lang, setLang] = useState(activeChild?.preferred_lang_code || 'en')
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [started, setStarted] = useState(false)

  // Quiz & hint-before-answer state
  const [qIdx, setQIdx] = useState(0)
  const [showHint, setShowHint] = useState(false)
  const [feedback, setFeedback] = useState(null)
  const [score, setScore] = useState(0)
  const [done, setDone] = useState(false)
  const [isSpeaking, setIsSpeaking] = useState(false)

  // Report a mistake state
  const [showReport, setShowReport] = useState(false)
  const [reportText, setReportText] = useState('')
  const [reportMsg, setReportMsg] = useState('')

  function load() {
    setLoading(true)
    setError('')
    const q = activeChild ? `?student_id=${activeChild.id}&standard=${standard}` : `?standard=${standard}`
    api(`/api/plan/today${q}`)
      .then((d) => {
        setData(d)
        setQIdx(0)
        setScore(0)
        setDone(false)
        setFeedback(null)
        setShowHint(false)
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false))
  }

  useEffect(() => {
    setStarted(false)
    load()
    return () => window.speechSynthesis?.cancel()
  }, [activeChild?.id, standard])

  function speak(text) {
    if (!window.speechSynthesis || !text) return
    window.speechSynthesis.cancel()
    const u = new SpeechSynthesisUtterance(text)
    u.lang = lang === 'mr' ? 'mr-IN' : lang === 'hi' ? 'hi-IN' : 'en-IN'
    u.onstart = () => setIsSpeaking(true)
    u.onend = () => setIsSpeaking(false)
    u.onerror = () => setIsSpeaking(false)
    window.speechSynthesis.speak(u)
  }

  async function chooseAnswer(choice) {
    const q = data.questions[qIdx]
    if (!q) return
    const res = await api('/api/plan/check', {
      method: 'POST',
      body: JSON.stringify({ student_id: activeChild?.id, question_id: q.id, choice }),
    })
    setFeedback(res)
    if (res.correct) {
      setScore((s) => s + 1)
      playUiTone('success')
    } else {
      playUiTone('gentle')
    }
    speak(res.correct ? `Great job! ${res.explanation}` : `Good try! ${res.explanation}`)
  }

  async function nextQuestion() {
    setFeedback(null)
    setShowHint(false)
    if (qIdx + 1 < data.questions.length) {
      setQIdx(qIdx + 1)
    } else {
      setDone(true)
      playUiTone('success')
      try {
        confetti({ particleCount: 70, spread: 64, origin: { y: 0.65 }, colors: ['#173B64', '#2B7192', '#E8B75B', '#54836A'] })
      } catch {}
      if (activeChild && data.lesson) {
        await api('/api/plan/complete-lesson', {
          method: 'POST',
          body: JSON.stringify({ student_id: activeChild.id, lesson_id: data.lesson.id, score, max_score: data.questions.length }),
        }).catch(() => {})
      }
    }
  }

  async function submitMistake(e) {
    e.preventDefault()
    if (!reportText.trim() || !data?.lesson) return
    await api('/api/plan/report-mistake', {
      method: 'POST',
      body: JSON.stringify({ lesson_id: data.lesson.id, reason: reportText }),
    })
    setReportText('')
    setShowReport(false)
    setReportMsg('Thank you! Mistake reported for teacher review.')
  }

  if (loading) {
    return (
      <div style={{ maxWidth: 820, margin: '0 auto', display: 'grid', gap: 16 }}>
        <SkeletonBlock height={52} />
        <SkeletonBlock height={240} />
        <SkeletonBlock height={120} />
      </div>
    )
  }
  if (error) return <div className="alert alert-error">Could not load Today screen: {error}</div>
  if (!data?.lesson) return <div className="card muted center">No approved daily lesson available yet for Standard {standard}.</div>

  const lesson = data.lesson
  const story = lang === 'mr' ? lesson.story_mr : lang === 'hi' ? lesson.story_hi : lesson.story_en
  const curQ = data.questions[qIdx]
  const isJunior = standard <= 5
  const completedCount = (data.all_lessons || []).filter((l) => l.completed).length
  const totalLessons = Math.max((data.all_lessons || []).length, 1)
  const planPct = Math.round((completedCount / totalLessons) * 100)
  const mood = done ? 'celebrating' : feedback ? (feedback.correct ? 'celebrating' : 'encouraging') : showHint ? 'thinking' : started ? 'explaining' : 'happy'

  return (
    <div style={{ maxWidth: 820, margin: '0 auto', display: 'grid', gap: 16 }}>
      <div className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <h1 style={{ color: 'var(--navy)' }}>
            {isJunior ? 'Today’s Fun Lesson' : 'Today’s Daily Lesson'}
          </h1>
          <div className="muted">
            Day {lesson.day_number} · {lesson.subject} · {lesson.chapter_title} · ~{lesson.duration_minutes} mins
          </div>
        </div>
        <div className="row-gap">
          {[3, 7].map((s) => (
            <button key={s} className={`btn btn-sm ${standard === s ? 'btn-primary' : ''}`} onClick={() => setStandard(s)}>
              Std {s}
            </button>
          ))}
          {[['en', 'EN'], ['mr', 'मराठी'], ['hi', 'हिन्दी']].map(([code, lbl]) => (
            <button key={code} className={`btn btn-sm ${lang === code ? 'btn-primary' : ''}`} onClick={() => setLang(code)}>
              {lbl}
            </button>
          ))}
          {onNavigate && (
            <button type="button" className="btn btn-sm" onClick={() => onNavigate('interactive-labs')}>
              <FlaskConical size={14} /> Labs
            </button>
          )}
        </div>
      </div>

      {reportMsg && <div className="alert alert-ok" style={{ marginBottom: 0 }}>{reportMsg}</div>}

      {/* Main Today card — age-adaptive styling */}
      <div
        className="card"
        style={{
          background: isJunior ? 'linear-gradient(180deg, #FBF9F4 0%, #FFFFFF 100%)' : '#FFFFFF',
          borderRadius: isJunior ? 20 : 14,
        }}
      >
        <CartoonTeacherAvatar
          ageLevel={isJunior ? '3-5' : '6-8'}
          expression={mood}
          isSpeaking={isSpeaking}
          message={
            !started
              ? `Ready for today’s ${lesson.duration_minutes}-minute lesson: "${lesson.title}"? Press Start when you’re ready!`
              : done
                ? `Wonderful work! You finished "${lesson.title}" (${score}/${data.questions.length}).`
                : story
          }
        />

        {!started ? (
          <div className="center" style={{ marginTop: 16 }}>
            <button
              className="btn btn-primary"
              style={{
                fontSize: isJunior ? '1.1rem' : '1rem',
                padding: isJunior ? '14px 40px' : '12px 32px',
                borderRadius: isJunior ? 14 : 10,
              }}
              onClick={() => { setStarted(true); playUiTone('tap'); speak(story) }}
            >
              <Play size={16} /> Start Lesson
            </button>
            <div className="muted" style={{ marginTop: 12, display: 'flex', gap: 18, justifyContent: 'center', flexWrap: 'wrap', fontSize: 13.5 }}>
              <span>Smart Revision due: <strong style={{ color: 'var(--navy)' }}><AnimatedCounter value={data.revision_due.length} /></strong></span>
              <span>Strong topics: <strong style={{ color: 'var(--sage)' }}><AnimatedCounter value={data.strong_topics_count} /></strong></span>
            </div>
          </div>
        ) : (
          <div className="row-gap" style={{ justifyContent: 'space-between', marginTop: 12 }}>
            <button className="btn btn-sm" onClick={() => speak(story)}><Volume2 size={14} /> Read Aloud</button>
            {lesson.vedic_tip && (
              <span className="muted" style={{ fontSize: 12.5, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <Lightbulb size={14} color="#B47E1E" /> {lesson.vedic_tip}
              </span>
            )}
            <button className="btn btn-sm" onClick={() => setShowReport((v) => !v)}><Flag size={13} /> Report a mistake</button>
          </div>
        )}
      </div>

      {showReport && (
        <div className="card">
          <form onSubmit={submitMistake} className="row-gap">
            <input value={reportText} onChange={(e) => setReportText(e.target.value)} placeholder="Describe the mistake in this lesson or translation…" style={{ flex: 1 }} required />
            <button className="btn btn-primary btn-sm">Send Report</button>
          </form>
        </div>
      )}

      {/* Interactive Quiz with Hint-Before-Answer & 1-3-7 Smart Revision */}
      {started && !done && curQ && (
        <div className="card center">
          <div className="muted tabular" style={{ fontSize: 12.5, fontWeight: 600 }}>
            Question {qIdx + 1} of {data.questions.length}
          </div>
          <h2 style={{ marginBottom: 8, color: 'var(--navy)', fontSize: isJunior ? '1.35rem' : '1.2rem' }}>{curQ.prompt}</h2>
          {curQ.visual_hint && <div style={{ fontSize: '1.75rem', marginBottom: 10 }}>{curQ.visual_hint}</div>}

          {!feedback && (
            <div style={{ marginBottom: 12 }}>
              <button className="btn btn-sm" onClick={() => setShowHint(true)}><Lightbulb size={13} /> Need a Hint?</button>
              {showHint && (
                <div className="alert" style={{ background: 'var(--surface-alt)', color: 'var(--text)', border: '1px solid var(--border)', marginTop: 8 }}>
                  {curQ.hint_text}
                </div>
              )}
            </div>
          )}

          <div className="row-gap" style={{ justifyContent: 'center' }}>
            {[['A', curQ.option_a], ['B', curQ.option_b], ['C', curQ.option_c]].map(([key, label]) => (
              <button
                key={key}
                className="btn"
                style={{
                  minWidth: isJunior ? 136 : 118,
                  padding: isJunior ? '12px 18px' : '9px 15px',
                  fontSize: isJunior ? 15 : 13.5,
                  fontWeight: 700,
                }}
                disabled={Boolean(feedback)}
                onClick={() => chooseAnswer(key)}
              >
                {key}. {label}
              </button>
            ))}
          </div>

          {feedback && (
            <div style={{ marginTop: 14 }}>
              <div className={`alert ${feedback.correct ? 'alert-ok' : 'alert-error'}`}>
                <strong>{feedback.correct ? 'Correct!' : 'Gentle tip:'}</strong> {feedback.explanation}
                {feedback.revision_status && <div style={{ marginTop: 4, fontSize: '0.85rem' }}>{feedback.revision_status}</div>}
              </div>
              <button className="btn btn-primary btn-sm" onClick={nextQuestion}>
                {qIdx + 1 < data.questions.length ? 'Next Question →' : 'Finish Lesson'}
              </button>
            </div>
          )}
        </div>
      )}

      {started && done && (
        <div className="card center" style={{ display: 'grid', gap: 10, justifyItems: 'center' }}>
          <ProgressRing value={Math.round((score / Math.max(data.questions.length, 1)) * 100)} size={86} stroke={8} color="#54836A" label={`${score} / ${data.questions.length}`} sub="Score" />
          <h2 style={{ margin: 0, color: 'var(--navy)' }}>Lesson Complete</h2>
          {lesson.writing_prompt && <p style={{ margin: 0 }}><strong>Optional Writing Task:</strong> {lesson.writing_prompt}</p>}
          <div className="row-gap" style={{ justifyContent: 'center', marginTop: 4 }}>
            <button className="btn btn-primary" onClick={load}>Load Next Day’s Lesson</button>
            {onNavigate && (
              <button className="btn" onClick={() => onNavigate('interactive-labs')}>
                <FlaskConical size={15} /> Try Interactive Labs
              </button>
            )}
          </div>
        </div>
      )}

      {/* Progress Track for the 5 Standard 3 / Standard 7 Trial Lessons */}
      <div className="card" style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: 20, alignItems: 'center' }}>
        <ProgressRing
          value={planPct}
          size={84}
          stroke={8}
          color={isJunior ? '#2B7192' : '#173B64'}
          label={`${completedCount}/${totalLessons}`}
          sub="Completed"
        />
        <div style={{ display: 'grid', gap: 10 }}>
          <h3 style={{ margin: 0, color: 'var(--navy)' }}>Standard {standard} Trial Plan ({totalLessons} Syllabus-Linked Lessons)</h3>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            {data.all_lessons.map((l) => (
              <div
                key={l.id}
                style={{
                  fontSize: 12.5,
                  padding: '6px 10px',
                  borderRadius: 8,
                  border: `1px solid ${l.completed ? 'rgba(84,131,106,0.35)' : 'var(--border)'}`,
                  background: l.completed ? 'var(--sage-soft)' : 'var(--surface-alt)',
                  color: l.completed ? '#2D5942' : 'var(--text)',
                  fontWeight: 600,
                }}
              >
                {l.completed ? 'Done · ' : ''}Day {l.day_number}: {l.title}
              </div>
            ))}
          </div>
          <div className="muted" style={{ fontSize: 12.5 }}>
            Smart Revision rule: wrong answers return after <strong>1, 3, and 7 days</strong>. A topic is marked strong only after solving it on separate days.
          </div>
        </div>
      </div>
    </div>
  )
}
